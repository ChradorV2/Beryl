use std::collections::HashSet;

use anyhow::{anyhow, bail, Context, Result};
use async_trait::async_trait;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::models::{
    AiringStatus, AnimeCharacterItem, AnimeEntry, AnimeStatus, CatalogAnime, CatalogManga,
    CatalogPage, DiscoverMangaQuery, DiscoverQuery, PendingSyncOp, PublishingStatus,
    RelatedMediaItem, SeasonQuery, ServiceKind, TopAnimeCategory, TopMangaCategory,
};
use crate::recommendations::{RichMangaProfile, RichMediaProfile, WeightedTag};
use crate::sync::{build_http_client, ensure_success, non_empty, SyncProvider, TokenStore};

pub const ANILIST_AUTH_URL: &str = "https://anilist.co/api/v2/oauth/authorize";
pub const ANILIST_GRAPHQL_URL: &str = "https://graphql.anilist.co";
pub const DEFAULT_ANILIST_CLIENT_ID: Option<&str> = option_env!("DEFAULT_ANILIST_CLIENT_ID");

/// Resolves the effective AniList Client ID from user settings or compile-time `DEFAULT_ANILIST_CLIENT_ID`.
pub fn resolve_client_id(configured: Option<&str>) -> Option<String> {
    configured
        .and_then(|s| {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        })
        .or_else(|| {
            DEFAULT_ANILIST_CLIENT_ID.and_then(|s| {
                let trimmed = s.trim();
                (!trimmed.is_empty()).then(|| trimmed.to_string())
            })
        })
}

const USER_LIST_QUERY: &str = r#"
query ($userId: Int) {
  MediaListCollection(userId: $userId, type: ANIME) {
    lists {
      entries {
        id
        status
        score(format: POINT_10_DECIMAL)
        progress
        notes
        updatedAt
        media {
          id
          idMal
          format
          status
          episodes
          averageScore
          season
          seasonYear
          startDate {
            year
            month
            day
          }
          endDate {
            year
            month
            day
          }
          nextAiringEpisode {
            episode
            airingAt
          }
          description(asHtml: false)
          genres
          synonyms
          title {
            romaji
            english
            native
          }
          coverImage {
            extraLarge
            large
          }
          bannerImage
          studios(isMain: true) {
            nodes {
              name
            }
          }
        }
      }
    }
  }
}
"#;

const SAVE_ENTRY_MUTATION: &str = r#"
mutation ($mediaId: Int!, $status: MediaListStatus, $scoreRaw: Int, $progress: Int, $notes: String) {
  SaveMediaListEntry(mediaId: $mediaId, status: $status, scoreRaw: $scoreRaw, progress: $progress, notes: $notes) {
    id
  }
}
"#;

const FIND_LIST_ENTRY_QUERY: &str = r#"
query ($userId: Int!, $mediaId: Int!) {
  MediaList(userId: $userId, mediaId: $mediaId) {
    id
  }
}
"#;

const DELETE_ENTRY_MUTATION: &str = r#"
mutation ($id: Int!) {
  DeleteMediaListEntry(id: $id) {
    deleted
  }
}
"#;

const SEARCH_QUERY: &str = r#"
query ($search: String!) {
  Page(page: 1, perPage: 25) {
    media(search: $search, type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
      id
      idMal
      format
      status
      episodes
      averageScore
      season
      seasonYear
      startDate {
        year
        month
        day
      }
      endDate {
        year
        month
        day
      }
      nextAiringEpisode {
        episode
        airingAt
      }
      description(asHtml: false)
      genres
      title {
        romaji
        english
        native
      }
      coverImage {
        extraLarge
        large
      }
      bannerImage
      studios(isMain: true) {
        nodes {
          name
        }
      }
    }
  }
}
"#;

const MANGA_SEARCH_QUERY: &str = r#"
query ($search: String!) {
  Page(page: 1, perPage: 25) {
    media(search: $search, type: MANGA, sort: POPULARITY_DESC, isAdult: false) {
      id
      idMal
      status
      format
      chapters
      volumes
      averageScore
      startDate {
        year
        month
        day
      }
      endDate {
        year
        month
        day
      }
      description(asHtml: false)
      genres
      title {
        romaji
        english
        native
      }
      coverImage {
        extraLarge
        large
      }
      staff(perPage: 3) {
        nodes {
          name {
            full
          }
        }
      }
    }
  }
}
"#;

const MANGA_DISCOVER_QUERY: &str = r#"
query (
  $search: String,
  $genres: [String],
  $format: MediaFormat,
  $status: MediaStatus,
  $sort: [MediaSort],
  $page: Int
) {
  Page(page: $page, perPage: 30) {
    pageInfo {
      currentPage
      lastPage
      hasNextPage
    }
    media(
      search: $search,
      genre_in: $genres,
      format: $format,
      status: $status,
      sort: $sort,
      type: MANGA,
      isAdult: false
    ) {
      id
      idMal
      status
      format
      chapters
      volumes
      averageScore
      startDate { year month day }
      endDate { year month day }
      description(asHtml: false)
      genres
      title { romaji english native }
      coverImage { extraLarge large }
      staff(perPage: 3) { nodes { name { full } } }
    }
  }
}
"#;

const RICH_MANGA_BY_MAL_IDS_QUERY: &str = r#"
query ($idMalIn: [Int]) {
  Page(page: 1, perPage: 50) {
    media(idMal_in: $idMalIn, type: MANGA, isAdult: false) {
      id
      idMal
      status
      format
      chapters
      volumes
      averageScore
      startDate { year month day }
      endDate { year month day }
      description(asHtml: false)
      genres
      tags { name rank isMediaSpoiler }
      title { romaji english native }
      coverImage { extraLarge large }
      staff(perPage: 3) { nodes { name { full } } }
    }
  }
}
"#;

const RICH_MANGA_CANDIDATES_QUERY: &str = r#"
query ($genres: [String], $page: Int) {
  Page(page: $page, perPage: 50) {
    media(genre_in: $genres, type: MANGA, sort: [SCORE_DESC, POPULARITY_DESC], isAdult: false) {
      id
      idMal
      status
      format
      chapters
      volumes
      averageScore
      startDate { year month day }
      endDate { year month day }
      description(asHtml: false)
      genres
      tags { name rank isMediaSpoiler }
      title { romaji english native }
      coverImage { extraLarge large }
      staff(perPage: 3) { nodes { name { full } } }
    }
  }
}
"#;

const SEASON_QUERY: &str = r#"
query ($season: MediaSeason!, $seasonYear: Int!, $page: Int) {
  Page(page: $page, perPage: 30) {
    pageInfo {
      currentPage
      lastPage
      hasNextPage
    }
    media(season: $season, seasonYear: $seasonYear, type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
      id
      idMal
      format
      status
      episodes
      averageScore
      season
      seasonYear
      startDate {
        year
        month
        day
      }
      endDate {
        year
        month
        day
      }
      nextAiringEpisode {
        episode
        airingAt
      }
      description(asHtml: false)
      genres
      title {
        romaji
        english
        native
      }
      coverImage {
        extraLarge
        large
      }
      bannerImage
      studios(isMain: true) {
        nodes {
          name
        }
      }
    }
  }
}
"#;

/// Persisted AniList OAuth2 implicit/PIN credentials and resolved viewer identity.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AniListTokens {
    pub access_token: String,
    pub user_id: i64,
    pub username: String,
}

/// Builds the desktop-safe OAuth2 Implicit/PIN authorization URL for AniList.
pub fn authorize_url(client_id: &str) -> String {
    let mut url = Url::parse(ANILIST_AUTH_URL).expect("valid AniList auth URL constant");
    url.query_pairs_mut()
        .append_pair("client_id", client_id.trim())
        .append_pair("response_type", "token");
    url.into()
}

/// Maps an AniList `MediaListStatus` string into the 5-bucket MAL status enum.
pub fn map_status(raw: &str) -> AnimeStatus {
    match raw.trim().to_ascii_uppercase().as_str() {
        "CURRENT" | "REPEATING" => AnimeStatus::Watching,
        "COMPLETED" => AnimeStatus::Completed,
        "PAUSED" => AnimeStatus::OnHold,
        "DROPPED" => AnimeStatus::Dropped,
        "PLANNING" => AnimeStatus::PlanToWatch,
        _ => AnimeStatus::PlanToWatch,
    }
}

/// Converts a unified `AnimeStatus` to an AniList `MediaListStatus` enum string.
pub fn to_anilist_status(status: AnimeStatus) -> &'static str {
    match status {
        AnimeStatus::Watching => "CURRENT",
        AnimeStatus::Completed => "COMPLETED",
        AnimeStatus::OnHold => "PAUSED",
        AnimeStatus::Dropped => "DROPPED",
        AnimeStatus::PlanToWatch => "PLANNING",
    }
}

/// Extracts a raw AniList access token from either a bare token, `Bearer <token>`, or redirect fragment URL.
pub fn extract_bearer_token(input: &str) -> Result<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        bail!("AniList access token cannot be empty");
    }
    let without_bearer = trimmed
        .strip_prefix("Bearer ")
        .or_else(|| trimmed.strip_prefix("bearer "))
        .unwrap_or(trimmed)
        .trim();

    if without_bearer.contains("access_token=") {
        if let Ok(parsed) = Url::parse(without_bearer) {
            if let Some(frag) = parsed.fragment() {
                if let Some((_, val)) = url::form_urlencoded::parse(frag.as_bytes())
                    .find(|(k, _)| k == "access_token")
                {
                    return Ok(val.into_owned());
                }
            }
            if let Some((_, val)) = parsed.query_pairs().find(|(k, _)| k == "access_token") {
                return Ok(val.into_owned());
            }
        }
        let query_like = without_bearer
            .split('#')
            .nth(1)
            .unwrap_or(without_bearer)
            .trim_start_matches('?');
        if let Some((_, val)) = url::form_urlencoded::parse(query_like.as_bytes())
            .find(|(k, _)| k == "access_token")
        {
            return Ok(val.into_owned());
        }
    }

    Ok(without_bearer.to_string())
}

/// Verifies an AniList access token against `graphql_url` and persists it into `token_store`.
pub async fn verify_and_save_token(
    token: &str,
    graphql_url: &str,
    token_store: &TokenStore,
) -> Result<AniListTokens> {
    let access_token = extract_bearer_token(token)?;
    let client = build_http_client();
    let data = execute_graphql(
        &client,
        graphql_url,
        Some(&access_token),
        "query { Viewer { id name } }",
        serde_json::json!({}),
    )
    .await?;

    let viewer: ViewerPayload = serde_json::from_value(data["Viewer"].clone())
        .context("failed to parse AniList Viewer response")?;
    let tokens = AniListTokens {
        access_token,
        user_id: viewer.id,
        username: viewer.name,
    };
    token_store.save_json(ServiceKind::AniList, &tokens)?;
    Ok(tokens)
}

/// AniList GraphQL `SyncProvider` implementation.
#[derive(Debug, Clone)]
pub struct AniListProvider {
    client: reqwest::Client,
    token_store: TokenStore,
    graphql_url: String,
}

impl AniListProvider {
    /// Creates an `AniListProvider` targeting the production AniList GraphQL endpoint.
    pub fn new(token_store: TokenStore) -> Self {
        Self::with_endpoint(token_store, ANILIST_GRAPHQL_URL)
    }

    /// Creates an `AniListProvider` targeting a custom GraphQL endpoint (useful for tests).
    pub fn with_endpoint(token_store: TokenStore, graphql_url: impl Into<String>) -> Self {
        Self {
            client: build_http_client(),
            token_store,
            graphql_url: graphql_url.into(),
        }
    }

    fn load_tokens(&self) -> Option<AniListTokens> {
        self.token_store
            .load_json::<AniListTokens>(ServiceKind::AniList)
            .ok()
            .flatten()
    }

    fn require_tokens(&self) -> Result<AniListTokens> {
        self.token_store
            .load_json::<AniListTokens>(ServiceKind::AniList)?
            .ok_or_else(|| anyhow!("AniList is not authenticated"))
    }
}

#[async_trait]
impl SyncProvider for AniListProvider {
    fn kind(&self) -> ServiceKind {
        ServiceKind::AniList
    }

    fn is_authenticated(&self) -> bool {
        self.load_tokens()
            .is_some_and(|t| !t.access_token.trim().is_empty())
    }

    fn authenticated_username(&self) -> Option<String> {
        self.load_tokens().map(|t| t.username)
    }

    async fn fetch_user_list(&self) -> Result<Vec<AnimeEntry>> {
        let tokens = self.require_tokens()?;
        let data = execute_graphql(
            &self.client,
            &self.graphql_url,
            Some(&tokens.access_token),
            USER_LIST_QUERY,
            serde_json::json!({ "userId": tokens.user_id }),
        )
        .await?;

        let collection: MediaListCollectionData =
            serde_json::from_value(data["MediaListCollection"].clone())
                .context("failed to parse AniList MediaListCollection")?;

        let mut seen_ids = HashSet::new();
        let mut entries = Vec::new();
        for list in collection.lists {
            for item in list.entries {
                if !seen_ids.insert(item.media.id) {
                    continue;
                }
                entries.push(map_list_item_to_entry(item));
            }
        }
        Ok(entries)
    }

    async fn push_entry(&self, op: &PendingSyncOp) -> Result<()> {
        let tokens = self.require_tokens()?;
        let media_id: i64 = op
            .service_id
            .parse()
            .with_context(|| format!("invalid AniList media id '{}'", op.service_id))?;

        let mut vars = serde_json::Map::new();
        vars.insert("mediaId".to_string(), serde_json::json!(media_id));
        if let Some(status) = op.status {
            vars.insert(
                "status".to_string(),
                serde_json::json!(to_anilist_status(status)),
            );
        }
        if let Some(score) = op.score {
            let score_raw = (score * 10.0).round().clamp(0.0, 100.0) as i32;
            vars.insert("scoreRaw".to_string(), serde_json::json!(score_raw));
        }
        if let Some(progress) = op.episodes_watched {
            vars.insert("progress".to_string(), serde_json::json!(progress));
        }
        if let Some(ref notes) = op.notes {
            vars.insert("notes".to_string(), serde_json::json!(notes));
        }

        execute_graphql(
            &self.client,
            &self.graphql_url,
            Some(&tokens.access_token),
            SAVE_ENTRY_MUTATION,
            serde_json::Value::Object(vars),
        )
        .await?;

        Ok(())
    }

    async fn delete_entry(&self, service_id: &str) -> Result<()> {
        let tokens = self.require_tokens()?;
        let media_id: i64 = service_id
            .parse()
            .with_context(|| format!("invalid AniList media id '{service_id}'"))?;

        let lookup = execute_graphql(
            &self.client,
            &self.graphql_url,
            Some(&tokens.access_token),
            FIND_LIST_ENTRY_QUERY,
            serde_json::json!({ "userId": tokens.user_id, "mediaId": media_id }),
        )
        .await;

        let entry_id = match lookup {
            Ok(data) => data["MediaList"]["id"].as_i64(),
            Err(err) if err.to_string().to_ascii_lowercase().contains("not found") => return Ok(()),
            Err(err) => return Err(err),
        };

        let Some(entry_id) = entry_id else {
            return Ok(());
        };

        execute_graphql(
            &self.client,
            &self.graphql_url,
            Some(&tokens.access_token),
            DELETE_ENTRY_MUTATION,
            serde_json::json!({ "id": entry_id }),
        )
        .await?;

        Ok(())
    }

    async fn search_anime(&self, query: &str) -> Result<Vec<CatalogAnime>> {
        search_public_catalog(&self.client, &self.graphql_url, query, ServiceKind::AniList).await
    }

    async fn fetch_season(&self, query: &SeasonQuery) -> Result<CatalogPage<CatalogAnime>> {
        fetch_public_season(&self.client, &self.graphql_url, query, ServiceKind::AniList).await
    }
}

pub(crate) async fn fetch_public_relations_by_mal_id(
    client: &reqwest::Client,
    graphql_url: &str,
    media_type: &str,
    mal_id: i64,
) -> Result<Vec<RelatedMediaItem>> {
    let al_type = match media_type.trim().to_ascii_lowercase().as_str() {
        "anime" => "ANIME",
        "manga" => "MANGA",
        other => bail!("unsupported AniList relations media_type: {other}"),
    };

    const QUERY: &str = r#"
        query ($idMal: Int, $type: MediaType) {
            Media(idMal: $idMal, type: $type) {
                relations {
                    edges {
                        relationType(version: 2)
                        node {
                            id
                            idMal
                            type
                            format
                            siteUrl
                            coverImage {
                                large
                                medium
                            }
                            title {
                                romaji
                                english
                            }
                        }
                    }
                }
            }
        }
    "#;

    let data = execute_graphql(
        client,
        graphql_url,
        None,
        QUERY,
        serde_json::json!({ "idMal": mal_id, "type": al_type }),
    )
    .await?;

    Ok(parse_anilist_relations_data(&data))
}

pub(crate) async fn fetch_public_anime_characters_by_mal_id(
    client: &reqwest::Client,
    graphql_url: &str,
    mal_id: i64,
) -> Result<Vec<AnimeCharacterItem>> {
    const QUERY: &str = r#"
        query ($idMal: Int) {
            Media(idMal: $idMal, type: ANIME) {
                characters(sort: [ROLE, RELEVANCE, ID], perPage: 20) {
                    edges {
                        role
                        node {
                            id
                            name {
                                full
                            }
                            image {
                                medium
                                large
                            }
                        }
                        voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) {
                            id
                            name {
                                full
                            }
                            image {
                                medium
                                large
                            }
                        }
                    }
                }
            }
        }
    "#;

    let data = execute_graphql(
        client,
        graphql_url,
        None,
        QUERY,
        serde_json::json!({ "idMal": mal_id }),
    )
    .await?;

    Ok(parse_anilist_characters_data(&data))
}

pub(crate) fn parse_anilist_characters_data(data: &serde_json::Value) -> Vec<AnimeCharacterItem> {
    let Some(edges) = data
        .pointer("/Media/characters/edges")
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };

    let mut seen_ids = HashSet::new();
    let mut main_chars = Vec::new();
    let mut supporting_chars = Vec::new();

    for edge in edges {
        let Some(node) = edge.get("node") else {
            continue;
        };
        let Some(character_id) = node.get("id").and_then(|v| v.as_i64()) else {
            continue;
        };
        if !seen_ids.insert(character_id) {
            continue;
        }
        let Some(name) = node
            .pointer("/name/full")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let role = match edge
            .get("role")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_ascii_uppercase()
            .as_str()
        {
            "MAIN" => "Main".to_string(),
            "BACKGROUND" => "Background".to_string(),
            _ => "Supporting".to_string(),
        };
        let image_url = node
            .pointer("/image/medium")
            .and_then(|v| v.as_str())
            .or_else(|| node.pointer("/image/large").and_then(|v| v.as_str()))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let jp_va = edge
            .get("voiceActors")
            .and_then(|v| v.as_array())
            .and_then(|vas| vas.first());

        let voice_actor_name = jp_va
            .and_then(|va| va.pointer("/name/full"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let voice_actor_image_url = jp_va
            .and_then(|va| va.pointer("/image/medium"))
            .and_then(|v| v.as_str())
            .or_else(|| {
                jp_va
                    .and_then(|va| va.pointer("/image/large"))
                    .and_then(|v| v.as_str())
            })
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let voice_actor_mal_id = jp_va.and_then(|va| va.get("id")).and_then(|v| v.as_i64());

        let item = AnimeCharacterItem {
            character_mal_id: character_id,
            name: name.to_string(),
            role: role.clone(),
            image_url,
            voice_actor_name,
            voice_actor_image_url,
            voice_actor_mal_id,
        };
        if role.eq_ignore_ascii_case("Main") {
            main_chars.push(item);
        } else {
            supporting_chars.push(item);
        }
    }

    main_chars.extend(supporting_chars);
    main_chars.truncate(20);
    main_chars
}

pub(crate) async fn fetch_public_relations_batch_by_mal_ids(
    client: &reqwest::Client,
    graphql_url: &str,
    mal_ids: &[i64],
) -> Result<std::collections::HashMap<i64, Vec<RelatedMediaItem>>> {
    let mut result = std::collections::HashMap::new();
    if mal_ids.is_empty() {
        return Ok(result);
    }

    const BATCH_QUERY: &str = r#"
        query ($idMals: [Int], $page: Int) {
            Page(page: $page, perPage: 50) {
                media(idMal_in: $idMals, type: ANIME) {
                    idMal
                    relations {
                        edges {
                            relationType(version: 2)
                            node {
                                id
                                idMal
                                type
                                format
                                siteUrl
                                coverImage {
                                    large
                                    medium
                                }
                                title {
                                    romaji
                                    english
                                }
                            }
                        }
                    }
                }
            }
        }
    "#;

    for chunk in mal_ids.chunks(50) {
        let data = execute_graphql(
            client,
            graphql_url,
            None,
            BATCH_QUERY,
            serde_json::json!({ "idMals": chunk, "page": 1 }),
        )
        .await?;
        for (mid, rels) in parse_anilist_batch_relations_data(&data) {
            result.insert(mid, rels);
        }
    }

    Ok(result)
}

pub(crate) fn parse_anilist_batch_relations_data(
    data: &serde_json::Value,
) -> std::collections::HashMap<i64, Vec<RelatedMediaItem>> {
    let mut out = std::collections::HashMap::new();
    let Some(media_list) = data.pointer("/Page/media").and_then(|v| v.as_array()) else {
        return out;
    };
    for media in media_list {
        let Some(mal_id) = media.get("idMal").and_then(|v| v.as_i64()) else {
            continue;
        };
        let edges = media
            .pointer("/relations/edges")
            .and_then(|v| v.as_array());
        let items = edges
            .map(|e| parse_anilist_relation_edges(e))
            .unwrap_or_default();
        out.insert(mal_id, items);
    }
    out
}

pub(crate) fn parse_anilist_relations_data(data: &serde_json::Value) -> Vec<RelatedMediaItem> {
    let Some(edges) = data
        .pointer("/Media/relations/edges")
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };
    parse_anilist_relation_edges(edges)
}

fn parse_anilist_relation_edges(edges: &[serde_json::Value]) -> Vec<RelatedMediaItem> {
    let mut items = Vec::new();

    for edge in edges {
        let Some(raw_rel) = edge.get("relationType").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some(node) = edge.get("node") else {
            continue;
        };
        let title = node
            .pointer("/title/romaji")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                node.pointer("/title/english")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            });
        let Some(title) = title else {
            continue;
        };

        let media_type = match node
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("ANIME")
            .to_ascii_uppercase()
            .as_str()
        {
            "MANGA" => "manga".to_string(),
            _ => "anime".to_string(),
        };

        let id_mal = node.get("idMal").and_then(|v| v.as_i64());
        let fallback_id = node.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
        let (mal_id, url) = if let Some(mid) = id_mal {
            (mid, format!("https://myanimelist.net/{media_type}/{mid}"))
        } else {
            let site_url = node
                .get("siteUrl")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("https://anilist.co/{media_type}/{fallback_id}"));
            (fallback_id, site_url)
        };

        let format = node
            .get("format")
            .and_then(|v| v.as_str())
            .and_then(format_anilist_media_format);
        let cover_url = node
            .pointer("/coverImage/large")
            .and_then(|v| v.as_str())
            .or_else(|| node.pointer("/coverImage/medium").and_then(|v| v.as_str()))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        items.push(RelatedMediaItem {
            mal_id,
            media_type,
            title: title.to_string(),
            url,
            relation: format_anilist_relation_label(raw_rel),
            format,
            cover_url,
        });
    }

    items.sort_by_key(|item| relation_sort_rank(&item.relation));
    items
}

fn format_anilist_media_format(raw: &str) -> Option<String> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "TV" => Some("TV".into()),
        "TV_SHORT" => Some("TV Short".into()),
        "MOVIE" => Some("Movie".into()),
        "SPECIAL" => Some("Special".into()),
        "OVA" => Some("OVA".into()),
        "ONA" => Some("ONA".into()),
        "MUSIC" => Some("Music".into()),
        "MANGA" => Some("Manga".into()),
        "NOVEL" => Some("Light Novel".into()),
        "ONE_SHOT" => Some("One-shot".into()),
        _ => None,
    }
}

fn format_anilist_relation_label(raw: &str) -> String {
    match raw.trim().to_ascii_uppercase().as_str() {
        "SEQUEL" => "Sequel".into(),
        "PREQUEL" => "Prequel".into(),
        "SIDE_STORY" => "Side Story".into(),
        "PARENT" => "Parent Story".into(),
        "ADAPTATION" => "Adaptation".into(),
        "SPIN_OFF" => "Spin-Off".into(),
        "ALTERNATIVE" => "Alternative Version".into(),
        "SUMMARY" => "Summary".into(),
        "CHARACTER" => "Character".into(),
        "COMPILATION" => "Compilation".into(),
        "CONTAINS" => "Contains".into(),
        "SOURCE" => "Source".into(),
        "OTHER" => "Other".into(),
        other => other
            .split('_')
            .filter(|p| !p.is_empty())
            .map(|p| {
                let mut chars = p.chars();
                match chars.next() {
                    Some(first) => {
                        format!(
                            "{}{}",
                            first.to_ascii_uppercase(),
                            chars.as_str().to_ascii_lowercase()
                        )
                    }
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" "),
    }
}

fn relation_sort_rank(label: &str) -> u8 {
    match label {
        "Prequel" => 0,
        "Sequel" => 1,
        "Side Story" => 2,
        "Parent Story" => 3,
        "Spin-Off" => 4,
        "Alternative Version" => 5,
        "Adaptation" => 6,
        "Summary" => 7,
        "Character" => 8,
        _ => 9,
    }
}

pub(crate) async fn search_public_catalog(
    client: &reqwest::Client,
    graphql_url: &str,
    query: &str,
    target_service: ServiceKind,
) -> Result<Vec<CatalogAnime>> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let data = execute_graphql(
        client,
        graphql_url,
        None,
        SEARCH_QUERY,
        serde_json::json!({ "search": trimmed }),
    )
    .await?;
    parse_catalog_page(&data, target_service)
}

const ANILIST_DISCOVER_PER_PAGE: u32 = 30;

fn parse_anilist_page_info(
    data: &serde_json::Value,
    requested_page: u32,
    per_page: u32,
    item_count: usize,
) -> (u32, bool, Option<u32>) {
    let page_info = data.get("Page").and_then(|p| p.get("pageInfo"));
    let current_page = page_info
        .and_then(|pi| pi.get("currentPage"))
        .and_then(|v| v.as_u64())
        .map(|v| (v as u32).max(1))
        .unwrap_or_else(|| requested_page.max(1));
    let has_next_page = page_info
        .and_then(|pi| pi.get("hasNextPage"))
        .and_then(|v| v.as_bool())
        .unwrap_or(item_count >= per_page as usize);
    let raw_last = page_info
        .and_then(|pi| pi.get("lastPage"))
        .and_then(|v| v.as_u64())
        .map(|v| (v as u32).max(1));
    let last_page = match (has_next_page, raw_last) {
        (false, _) => Some(current_page),
        (true, Some(last)) => Some(last.max(current_page + 1)),
        (true, None) => None,
    };
    (current_page, has_next_page, last_page)
}

pub(crate) async fn fetch_public_season(
    client: &reqwest::Client,
    graphql_url: &str,
    query: &SeasonQuery,
    target_service: ServiceKind,
) -> Result<CatalogPage<CatalogAnime>> {
    let season = normalize_anilist_season(&query.season)?;
    let requested_page = query.page.unwrap_or(1).max(1);
    let data = execute_graphql(
        client,
        graphql_url,
        None,
        SEASON_QUERY,
        serde_json::json!({
            "season": season,
            "seasonYear": query.year,
            "page": requested_page
        }),
    )
    .await?;
    let items = parse_catalog_page(&data, target_service)?;
    let (current_page, has_next_page, last_page) =
        parse_anilist_page_info(&data, requested_page, ANILIST_DISCOVER_PER_PAGE, items.len());
    Ok(CatalogPage {
        items,
        current_page,
        per_page: ANILIST_DISCOVER_PER_PAGE,
        has_next_page,
        last_page,
    })
}

const DISCOVER_QUERY: &str = r#"
query (
  $page: Int,
  $search: String,
  $genres: [String],
  $format: MediaFormat,
  $season: MediaSeason,
  $seasonYear: Int,
  $status: MediaStatus,
  $sort: [MediaSort]
) {
  Page(page: $page, perPage: 30) {
    pageInfo {
      currentPage
      lastPage
      hasNextPage
    }
    media(
      type: ANIME,
      isAdult: false,
      search: $search,
      genre_in: $genres,
      format: $format,
      season: $season,
      seasonYear: $seasonYear,
      status: $status,
      sort: $sort
    ) {
      id
      idMal
      format
      status
      episodes
      averageScore
      season
      seasonYear
      startDate { year month day }
      endDate { year month day }
      nextAiringEpisode { episode airingAt }
      description(asHtml: false)
      genres
      title { romaji english native }
      coverImage { extraLarge large }
      bannerImage
      studios(isMain: true) { nodes { name } }
    }
  }
}
"#;

const RICH_BY_MAL_IDS_QUERY: &str = r#"
query ($idMalIn: [Int]) {
  Page(page: 1, perPage: 50) {
    media(type: ANIME, idMal_in: $idMalIn, isAdult: false) {
      id
      idMal
      format
      status
      episodes
      averageScore
      season
      seasonYear
      startDate { year month day }
      endDate { year month day }
      nextAiringEpisode { episode airingAt }
      description(asHtml: false)
      genres
      tags { name rank isMediaSpoiler }
      title { romaji english native }
      coverImage { extraLarge large }
      bannerImage
      studios(isMain: true) { nodes { name } }
    }
  }
}
"#;

const RICH_CANDIDATES_QUERY: &str = r#"
query ($page: Int, $genres: [String]) {
  Page(page: $page, perPage: 50) {
    media(type: ANIME, isAdult: false, genre_in: $genres, sort: [SCORE_DESC, POPULARITY_DESC]) {
      id
      idMal
      format
      status
      episodes
      averageScore
      season
      seasonYear
      startDate { year month day }
      endDate { year month day }
      nextAiringEpisode { episode airingAt }
      description(asHtml: false)
      genres
      tags { name rank isMediaSpoiler }
      title { romaji english native }
      coverImage { extraLarge large }
      bannerImage
      studios(isMain: true) { nodes { name } }
    }
  }
}
"#;

pub(crate) async fn discover_public_catalog(
    client: &reqwest::Client,
    graphql_url: &str,
    query: &DiscoverQuery,
    target_service: ServiceKind,
) -> Result<CatalogPage<CatalogAnime>> {
    let requested_page = query.page.unwrap_or(1).max(1);
    let mut vars = serde_json::Map::new();
    vars.insert("page".to_string(), serde_json::json!(requested_page));

    if let Some(q) = query.query.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        vars.insert("search".to_string(), serde_json::json!(q));
    }
    if !query.genres.is_empty() {
        vars.insert("genres".to_string(), serde_json::json!(query.genres));
    }
    if let Some(fmt) = query.format.as_deref().and_then(normalize_anilist_format) {
        vars.insert("format".to_string(), serde_json::json!(fmt));
    }
    if let Some(season) = query.season.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        vars.insert(
            "season".to_string(),
            serde_json::json!(normalize_anilist_season(season)?),
        );
    }
    if let Some(year) = query.year {
        vars.insert("seasonYear".to_string(), serde_json::json!(year));
    }
    if let Some(airing) = query.airing_status {
        vars.insert("status".to_string(), serde_json::json!(to_anilist_airing_status(airing)));
    }

    let sort = match query.sort.as_deref().map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("score") => vec!["SCORE_DESC", "POPULARITY_DESC"],
        Some("newest") => vec!["START_DATE_DESC", "POPULARITY_DESC"],
        _ => vec!["POPULARITY_DESC", "SCORE_DESC"],
    };
    vars.insert("sort".to_string(), serde_json::json!(sort));

    let data = execute_graphql(
        client,
        graphql_url,
        None,
        DISCOVER_QUERY,
        serde_json::Value::Object(vars),
    )
    .await?;
    let items = parse_catalog_page(&data, target_service)?;
    let (current_page, has_next_page, last_page) =
        parse_anilist_page_info(&data, requested_page, ANILIST_DISCOVER_PER_PAGE, items.len());
    Ok(CatalogPage {
        items,
        current_page,
        per_page: ANILIST_DISCOVER_PER_PAGE,
        has_next_page,
        last_page,
    })
}

pub(crate) async fn fetch_public_top_anime(
    client: &reqwest::Client,
    graphql_url: &str,
    category: TopAnimeCategory,
    page: u32,
    target_service: ServiceKind,
) -> Result<CatalogPage<CatalogAnime>> {
    let requested_page = page.max(1);
    let mut vars = serde_json::Map::new();
    vars.insert("page".to_string(), serde_json::json!(requested_page));
    match category {
        TopAnimeCategory::TopRated => {
            vars.insert("sort".to_string(), serde_json::json!(["SCORE_DESC"]));
        }
        TopAnimeCategory::MostPopular => {
            vars.insert("sort".to_string(), serde_json::json!(["POPULARITY_DESC"]));
        }
        TopAnimeCategory::TopAiring => {
            vars.insert("status".to_string(), serde_json::json!("RELEASING"));
            vars.insert("sort".to_string(), serde_json::json!(["POPULARITY_DESC", "SCORE_DESC"]));
        }
        TopAnimeCategory::TopUpcoming => {
            vars.insert("status".to_string(), serde_json::json!("NOT_YET_RELEASED"));
            vars.insert("sort".to_string(), serde_json::json!(["POPULARITY_DESC"]));
        }
    }
    let data = execute_graphql(
        client,
        graphql_url,
        None,
        DISCOVER_QUERY,
        serde_json::Value::Object(vars),
    )
    .await?;
    let items = parse_catalog_page(&data, target_service)?;
    let (current_page, has_next_page, last_page) =
        parse_anilist_page_info(&data, requested_page, ANILIST_DISCOVER_PER_PAGE, items.len());
    Ok(CatalogPage {
        items,
        current_page,
        per_page: ANILIST_DISCOVER_PER_PAGE,
        has_next_page,
        last_page,
    })
}

pub(crate) async fn search_public_manga_catalog(
    client: &reqwest::Client,
    graphql_url: &str,
    query: &str,
    target_service: ServiceKind,
) -> Result<Vec<CatalogManga>> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let data = execute_graphql(
        client,
        graphql_url,
        None,
        MANGA_SEARCH_QUERY,
        serde_json::json!({ "search": trimmed }),
    )
    .await?;
    let media_arr = data
        .get("Page")
        .and_then(|p| p.get("media"))
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(media_arr
        .iter()
        .filter_map(|item| parse_manga_media_item(item, target_service))
        .collect())
}

fn format_fuzzy_date_json(val: Option<&serde_json::Value>) -> Option<String> {
    let obj = val?;
    let year = obj.get("year").and_then(|v| v.as_i64())?;
    let month = obj.get("month").and_then(|v| v.as_u64());
    let day = obj.get("day").and_then(|v| v.as_u64());
    match (month, day) {
        (Some(m), Some(d)) => Some(format!("{year:04}-{m:02}-{d:02}")),
        (Some(m), None) => Some(format!("{year:04}-{m:02}")),
        _ => Some(format!("{year:04}")),
    }
}

fn parse_manga_media_item(
    item: &serde_json::Value,
    target_service: ServiceKind,
) -> Option<CatalogManga> {
    let al_id = item.get("id").and_then(|v| v.as_i64()).unwrap_or_default();
    let mal_id = item.get("idMal").and_then(|v| v.as_i64());
    if target_service == ServiceKind::MyAnimeList && mal_id.is_none() {
        return None;
    }
    let service_id = if target_service == ServiceKind::MyAnimeList {
        mal_id.unwrap().to_string()
    } else {
        al_id.to_string()
    };
    let non_empty_str = |obj: &serde_json::Value, key: &str| {
        obj.get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    };
    let title_obj = item.get("title");
    let title = title_obj.and_then(|t| {
        non_empty_str(t, "romaji")
            .or_else(|| non_empty_str(t, "english"))
            .or_else(|| non_empty_str(t, "native"))
    })?;
    let title_english = title_obj.and_then(|t| non_empty_str(t, "english"));
    let synopsis = item
        .get("description")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let chapters_total = item
        .get("chapters")
        .and_then(|v| v.as_u64())
        .and_then(|v| u32::try_from(v).ok())
        .filter(|&v| v > 0);
    let volumes_total = item
        .get("volumes")
        .and_then(|v| v.as_u64())
        .and_then(|v| u32::try_from(v).ok())
        .filter(|&v| v > 0);
    let score = item
        .get("averageScore")
        .and_then(|v| v.as_f64())
        .map(|s| (s / 10.0) as f32);
    let genres = item
        .get("genres")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|g| g.as_str().map(ToString::to_string))
                .collect()
        })
        .unwrap_or_default();
    let authors = item
        .get("staff")
        .and_then(|s| s.get("nodes"))
        .and_then(|n| n.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|node| {
                    node.get("name")
                        .and_then(|n| n.get("full"))
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string)
                })
                .collect()
        })
        .unwrap_or_default();
    let media_type = item
        .get("format")
        .and_then(|v| v.as_str())
        .map(|f| f.to_ascii_lowercase());
    let publishing_status = item
        .get("status")
        .and_then(|v| v.as_str())
        .and_then(|raw| match raw.trim().to_ascii_uppercase().as_str() {
            "RELEASING" => Some(PublishingStatus::CurrentlyPublishing),
            "FINISHED" => Some(PublishingStatus::Finished),
            "NOT_YET_RELEASED" => Some(PublishingStatus::NotYetPublished),
            "HIATUS" => Some(PublishingStatus::OnHiatus),
            "CANCELLED" => Some(PublishingStatus::Discontinued),
            _ => None,
        });
    let start_date = format_fuzzy_date_json(item.get("startDate"));
    let end_date = format_fuzzy_date_json(item.get("endDate"));
    let cover_url = item
        .get("coverImage")
        .and_then(|c| non_empty_str(c, "extraLarge").or_else(|| non_empty_str(c, "large")));

    Some(CatalogManga {
        service: target_service,
        service_id,
        mal_id,
        title,
        title_english,
        synopsis,
        chapters_total,
        volumes_total,
        score,
        genres,
        authors,
        media_type,
        publishing_status,
        start_date,
        end_date,
        cover_url,
    })
}

fn parse_rich_manga_page(
    data: &serde_json::Value,
    target_service: ServiceKind,
) -> Vec<RichMangaProfile> {
    let media_arr = data
        .get("Page")
        .and_then(|p| p.get("media"))
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for item in &media_arr {
        let Some(catalog) = parse_manga_media_item(item, target_service) else {
            continue;
        };
        let tags = item
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| {
                        let spoiler = t
                            .get("isMediaSpoiler")
                            .and_then(|b| b.as_bool())
                            .unwrap_or(false);
                        if spoiler {
                            return None;
                        }
                        let name = t.get("name")?.as_str()?.trim().to_string();
                        let rank = t.get("rank").and_then(|r| r.as_u64()).unwrap_or(0) as u32;
                        (!name.is_empty() && rank > 0).then_some(WeightedTag { name, rank })
                    })
                    .collect()
            })
            .unwrap_or_default();
        out.push(RichMangaProfile { catalog, tags });
    }
    out
}

pub(crate) async fn discover_public_manga_catalog(
    client: &reqwest::Client,
    graphql_url: &str,
    query: &DiscoverMangaQuery,
    target_service: ServiceKind,
) -> Result<CatalogPage<CatalogManga>> {
    let requested_page = query.page.unwrap_or(1).max(1);
    let mut vars = serde_json::Map::new();
    vars.insert("page".to_string(), serde_json::json!(requested_page));
    if let Some(q) = query.query.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        vars.insert("search".to_string(), serde_json::json!(q));
    }
    if !query.genres.is_empty() {
        vars.insert("genres".to_string(), serde_json::json!(query.genres));
    }
    if let Some(fmt) = query.format.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        vars.insert("format".to_string(), serde_json::json!(fmt.to_ascii_uppercase()));
    }
    if let Some(status) = query.publishing_status {
        let al_status = match status {
            PublishingStatus::CurrentlyPublishing => "RELEASING",
            PublishingStatus::Finished => "FINISHED",
            PublishingStatus::NotYetPublished => "NOT_YET_RELEASED",
            PublishingStatus::OnHiatus => "HIATUS",
            PublishingStatus::Discontinued => "CANCELLED",
        };
        vars.insert("status".to_string(), serde_json::json!(al_status));
    }
    let sort_arr = match query.sort.as_deref().unwrap_or("popularity") {
        "score" => vec!["SCORE_DESC", "POPULARITY_DESC"],
        "newest" => vec!["START_DATE_DESC", "POPULARITY_DESC"],
        _ => vec!["POPULARITY_DESC"],
    };
    vars.insert("sort".to_string(), serde_json::json!(sort_arr));

    let data = execute_graphql(
        client,
        graphql_url,
        None,
        MANGA_DISCOVER_QUERY,
        serde_json::Value::Object(vars),
    )
    .await?;
    let media_arr = data
        .get("Page")
        .and_then(|p| p.get("media"))
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();
    let items: Vec<CatalogManga> = media_arr
        .iter()
        .filter_map(|item| parse_manga_media_item(item, target_service))
        .collect();
    let (current_page, has_next_page, last_page) =
        parse_anilist_page_info(&data, requested_page, ANILIST_DISCOVER_PER_PAGE, items.len());
    Ok(CatalogPage {
        items,
        current_page,
        per_page: ANILIST_DISCOVER_PER_PAGE,
        has_next_page,
        last_page,
    })
}

pub(crate) async fn fetch_public_top_manga(
    client: &reqwest::Client,
    graphql_url: &str,
    category: TopMangaCategory,
    page: u32,
    target_service: ServiceKind,
) -> Result<CatalogPage<CatalogManga>> {
    let requested_page = page.max(1);
    let mut vars = serde_json::Map::new();
    vars.insert("page".to_string(), serde_json::json!(requested_page));
    match category {
        TopMangaCategory::TopRated => {
            vars.insert("sort".to_string(), serde_json::json!(["SCORE_DESC"]));
        }
        TopMangaCategory::MostPopular => {
            vars.insert("sort".to_string(), serde_json::json!(["POPULARITY_DESC"]));
        }
        TopMangaCategory::TopPublishing => {
            vars.insert("status".to_string(), serde_json::json!("RELEASING"));
            vars.insert(
                "sort".to_string(),
                serde_json::json!(["POPULARITY_DESC", "SCORE_DESC"]),
            );
        }
        TopMangaCategory::TopUpcoming => {
            vars.insert("status".to_string(), serde_json::json!("NOT_YET_RELEASED"));
            vars.insert("sort".to_string(), serde_json::json!(["POPULARITY_DESC"]));
        }
    }
    let data = execute_graphql(
        client,
        graphql_url,
        None,
        MANGA_DISCOVER_QUERY,
        serde_json::Value::Object(vars),
    )
    .await?;
    let media_arr = data
        .get("Page")
        .and_then(|p| p.get("media"))
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();
    let items: Vec<CatalogManga> = media_arr
        .iter()
        .filter_map(|item| parse_manga_media_item(item, target_service))
        .collect();
    let (current_page, has_next_page, last_page) =
        parse_anilist_page_info(&data, requested_page, ANILIST_DISCOVER_PER_PAGE, items.len());
    Ok(CatalogPage {
        items,
        current_page,
        per_page: ANILIST_DISCOVER_PER_PAGE,
        has_next_page,
        last_page,
    })
}

pub(crate) async fn fetch_rich_manga_profiles_by_mal_ids(
    client: &reqwest::Client,
    graphql_url: &str,
    mal_ids: &[i64],
    target_service: ServiceKind,
) -> Result<Vec<RichMangaProfile>> {
    if mal_ids.is_empty() {
        return Ok(Vec::new());
    }
    let chunk: Vec<i64> = mal_ids.iter().copied().take(50).collect();
    let data = execute_graphql(
        client,
        graphql_url,
        None,
        RICH_MANGA_BY_MAL_IDS_QUERY,
        serde_json::json!({ "idMalIn": chunk }),
    )
    .await?;
    Ok(parse_rich_manga_page(&data, target_service))
}

pub(crate) async fn fetch_rich_manga_recommendation_candidates(
    client: &reqwest::Client,
    graphql_url: &str,
    top_genres: &[String],
    target_service: ServiceKind,
) -> Result<Vec<RichMangaProfile>> {
    let mut combined = Vec::new();
    let mut vars_p1 = serde_json::Map::new();
    vars_p1.insert("page".to_string(), serde_json::json!(1));
    if !top_genres.is_empty() {
        vars_p1.insert("genres".to_string(), serde_json::json!(top_genres));
    }
    let data_p1 = execute_graphql(
        client,
        graphql_url,
        None,
        RICH_MANGA_CANDIDATES_QUERY,
        serde_json::Value::Object(vars_p1),
    )
    .await?;
    combined.extend(parse_rich_manga_page(&data_p1, target_service));

    let mut vars_p2 = serde_json::Map::new();
    vars_p2.insert("page".to_string(), serde_json::json!(2));
    if !top_genres.is_empty() {
        vars_p2.insert("genres".to_string(), serde_json::json!(top_genres));
    }
    if let Ok(data_p2) = execute_graphql(
        client,
        graphql_url,
        None,
        RICH_MANGA_CANDIDATES_QUERY,
        serde_json::Value::Object(vars_p2),
    )
    .await
    {
        combined.extend(parse_rich_manga_page(&data_p2, target_service));
    }
    Ok(combined)
}

pub(crate) async fn fetch_rich_profiles_by_mal_ids(
    client: &reqwest::Client,
    graphql_url: &str,
    mal_ids: &[i64],
    target_service: ServiceKind,
) -> Result<Vec<RichMediaProfile>> {
    if mal_ids.is_empty() {
        return Ok(Vec::new());
    }
    let chunk: Vec<i64> = mal_ids.iter().copied().take(50).collect();
    let data = execute_graphql(
        client,
        graphql_url,
        None,
        RICH_BY_MAL_IDS_QUERY,
        serde_json::json!({ "idMalIn": chunk }),
    )
    .await?;
    parse_rich_page(&data, target_service)
}

pub(crate) async fn fetch_rich_recommendation_candidates(
    client: &reqwest::Client,
    graphql_url: &str,
    top_genres: &[String],
    target_service: ServiceKind,
) -> Result<Vec<RichMediaProfile>> {
    let mut combined = Vec::new();
    let mut vars_p1 = serde_json::Map::new();
    vars_p1.insert("page".to_string(), serde_json::json!(1));
    if !top_genres.is_empty() {
        vars_p1.insert("genres".to_string(), serde_json::json!(top_genres));
    }

    let data_p1 = execute_graphql(
        client,
        graphql_url,
        None,
        RICH_CANDIDATES_QUERY,
        serde_json::Value::Object(vars_p1),
    )
    .await?;
    combined.extend(parse_rich_page(&data_p1, target_service)?);

    // Fetch a second page of broadly acclaimed anime to widen thematic coverage.
    let data_p2 = execute_graphql(
        client,
        graphql_url,
        None,
        RICH_CANDIDATES_QUERY,
        serde_json::json!({ "page": 2 }),
    )
    .await;
    if let Ok(d2) = data_p2 {
        if let Ok(extra) = parse_rich_page(&d2, target_service) {
            combined.extend(extra);
        }
    }

    Ok(combined)
}

fn normalize_anilist_format(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "TV" => Some("TV"),
        "MOVIE" => Some("MOVIE"),
        "OVA" => Some("OVA"),
        "ONA" => Some("ONA"),
        "SPECIAL" => Some("SPECIAL"),
        _ => None,
    }
}

fn to_anilist_airing_status(status: AiringStatus) -> &'static str {
    match status {
        AiringStatus::CurrentlyAiring => "RELEASING",
        AiringStatus::FinishedAiring => "FINISHED",
        AiringStatus::NotYetAired => "NOT_YET_RELEASED",
    }
}

fn parse_rich_page(
    data: &serde_json::Value,
    target_service: ServiceKind,
) -> Result<Vec<RichMediaProfile>> {
    let page: RichPageData =
        serde_json::from_value(data["Page"].clone()).context("failed to parse AniList RichPage")?;
    Ok(page
        .media
        .into_iter()
        .filter_map(|item| {
            let tags = item
                .tags
                .into_iter()
                .filter(|t| !t.is_media_spoiler.unwrap_or(false))
                .map(|t| WeightedTag {
                    name: t.name,
                    rank: t.rank.unwrap_or(50),
                })
                .collect();
            let catalog = map_media_to_catalog(item.media, target_service)?;
            Some(RichMediaProfile { catalog, tags })
        })
        .collect())
}

pub(crate) async fn execute_graphql<V: Serialize>(
    client: &reqwest::Client,
    url: &str,
    token: Option<&str>,
    query: &str,
    variables: V,
) -> Result<serde_json::Value> {
    let mut req = client
        .post(url)
        .header("Accept", "application/json")
        .json(&serde_json::json!({
            "query": query,
            "variables": variables,
        }));
    if let Some(tok) = token {
        req = req.bearer_auth(tok);
    }

    let resp = req.send().await.context("AniList GraphQL request failed")?;
    let resp = ensure_success(resp, "AniList GraphQL").await?;
    let payload: GraphQlEnvelope = resp
        .json()
        .await
        .context("failed to decode AniList GraphQL response")?;

    if let Some(errors) = payload.errors {
        if let Some(first) = errors.first() {
            bail!("AniList GraphQL error: {}", first.message);
        }
    }

    payload
        .data
        .ok_or_else(|| anyhow!("AniList GraphQL response missing data field"))
}

fn parse_catalog_page(
    data: &serde_json::Value,
    target_service: ServiceKind,
) -> Result<Vec<CatalogAnime>> {
    let page: PageData =
        serde_json::from_value(data["Page"].clone()).context("failed to parse AniList Page")?;
    Ok(page
        .media
        .into_iter()
        .filter_map(|media| map_media_to_catalog(media, target_service))
        .collect())
}

fn normalize_anilist_season(raw: &str) -> Result<&'static str> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "WINTER" => Ok("WINTER"),
        "SPRING" => Ok("SPRING"),
        "SUMMER" => Ok("SUMMER"),
        "FALL" | "AUTUMN" => Ok("FALL"),
        other => bail!("unsupported season '{other}'"),
    }
}

fn map_media_to_catalog(media: AniListMedia, target_service: ServiceKind) -> Option<CatalogAnime> {
    let service_id = match target_service {
        ServiceKind::MyAnimeList => media.id_mal?.to_string(),
        _ => media.id.to_string(),
    };
    let title = pick_title(&media.title);
    let cover_url = media
        .cover_image
        .as_ref()
        .and_then(|c| c.extra_large.clone().or_else(|| c.large.clone()));
    let studio = media
        .studios
        .and_then(|s| s.nodes.into_iter().next())
        .map(|s| s.name);

    let airing_status = media.status.as_deref().and_then(map_airing_status);
    let start_date = format_fuzzy_date(media.start_date.as_ref());
    let end_date = format_fuzzy_date(media.end_date.as_ref());
    let next_airing_episode = media.next_airing_episode.as_ref().map(|n| n.episode);
    let next_airing_at = media.next_airing_episode.as_ref().map(|n| n.airing_at);

    Some(CatalogAnime {
        service: target_service,
        service_id,
        mal_id: media.id_mal,
        title,
        title_english: non_empty(media.title.english),
        synopsis: non_empty(media.description),
        episodes_total: media.episodes.filter(|&e| e > 0),
        score: media.average_score.map(|s| s as f32 / 10.0),
        genres: media.genres,
        studio,
        season: media.season.map(|s| s.to_ascii_lowercase()),
        season_year: media.season_year,
        cover_url,
        banner_url: non_empty(media.banner_image),
        airing_status,
        start_date,
        end_date,
        next_airing_episode,
        next_airing_at,
        media_type: non_empty(media.format).map(|s| s.to_ascii_lowercase()),
    })
}

fn map_list_item_to_entry(item: MediaListItem) -> AnimeEntry {
    let media = item.media;
    let title = pick_title(&media.title);
    let cover_url = media
        .cover_image
        .as_ref()
        .and_then(|c| c.extra_large.clone().or_else(|| c.large.clone()));
    let studio = media
        .studios
        .and_then(|s| s.nodes.into_iter().next())
        .map(|s| s.name);
    let airing_status = media.status.as_deref().and_then(map_airing_status);
    let start_date = format_fuzzy_date(media.start_date.as_ref());
    let end_date = format_fuzzy_date(media.end_date.as_ref());
    let next_airing_episode = media.next_airing_episode.as_ref().map(|n| n.episode);
    let next_airing_at = media.next_airing_episode.as_ref().map(|n| n.airing_at);

    AnimeEntry {
        id: 0,
        service: ServiceKind::AniList,
        service_id: media.id.to_string(),
        mal_id: media.id_mal,
        title,
        title_english: non_empty(media.title.english),
        title_native: non_empty(media.title.native),
        synonyms: media.synonyms,
        status: map_status(&item.status),
        episodes_watched: item.progress.unwrap_or(0),
        episodes_total: media.episodes.filter(|&e| e > 0),
        score: item.score.unwrap_or(0.0),
        mean_score: media.average_score.filter(|&s| s > 0).map(|s| s as f32 / 10.0),
        synopsis: non_empty(media.description),
        genres: media.genres,
        studio,
        season: media.season.map(|s| s.to_ascii_lowercase()),
        season_year: media.season_year,
        cover_url,
        banner_url: non_empty(media.banner_image),
        local_episodes: Vec::new(),
        notes: non_empty(item.notes),
        updated_at: item.updated_at.unwrap_or_else(|| Utc::now().timestamp()),
        airing_status,
        start_date,
        end_date,
        next_airing_episode,
        next_airing_at,
        is_rewatching: false,
        num_times_rewatched: 0,
        user_start_date: None,
        user_finish_date: None,
        media_type: non_empty(media.format).map(|s| s.to_ascii_lowercase()),
        broadcast_day: None,
        broadcast_time: None,
        custom_tags: Vec::new(),
    }
}

fn map_airing_status(raw: &str) -> Option<AiringStatus> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "RELEASING" => Some(AiringStatus::CurrentlyAiring),
        "FINISHED" => Some(AiringStatus::FinishedAiring),
        "NOT_YET_RELEASED" => Some(AiringStatus::NotYetAired),
        _ => None,
    }
}

fn format_fuzzy_date(date: Option<&AniListFuzzyDate>) -> Option<String> {
    let d = date?;
    let year = d.year?;
    match (d.month, d.day) {
        (Some(m), Some(day)) => Some(format!("{year:04}-{m:02}-{day:02}")),
        (Some(m), None) => Some(format!("{year:04}-{m:02}")),
        _ => Some(format!("{year:04}")),
    }
}

fn pick_title(title: &AniListTitle) -> String {
    title
        .romaji
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| title.english.as_deref().filter(|s| !s.trim().is_empty()))
        .or_else(|| title.native.as_deref().filter(|s| !s.trim().is_empty()))
        .unwrap_or("Untitled")
        .to_string()
}

#[derive(Debug, Deserialize)]
struct GraphQlEnvelope {
    data: Option<serde_json::Value>,
    errors: Option<Vec<GraphQlError>>,
}

#[derive(Debug, Deserialize)]
struct GraphQlError {
    message: String,
}

#[derive(Debug, Deserialize)]
struct ViewerPayload {
    id: i64,
    name: String,
}

#[derive(Debug, Deserialize)]
struct MediaListCollectionData {
    #[serde(default)]
    lists: Vec<MediaListGroup>,
}

#[derive(Debug, Deserialize)]
struct MediaListGroup {
    #[serde(default)]
    entries: Vec<MediaListItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MediaListItem {
    status: String,
    score: Option<f32>,
    progress: Option<u32>,
    notes: Option<String>,
    updated_at: Option<i64>,
    media: AniListMedia,
}

#[derive(Debug, Deserialize)]
struct PageData {
    #[serde(default)]
    media: Vec<AniListMedia>,
}

#[derive(Debug, Deserialize)]
struct RichPageData {
    #[serde(default)]
    media: Vec<AniListRichMedia>,
}

#[derive(Debug, Deserialize)]
struct AniListRichMedia {
    #[serde(flatten)]
    media: AniListMedia,
    #[serde(default)]
    tags: Vec<AniListTag>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AniListTag {
    name: String,
    rank: Option<u32>,
    is_media_spoiler: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AniListMedia {
    id: i64,
    id_mal: Option<i64>,
    format: Option<String>,
    status: Option<String>,
    episodes: Option<u32>,
    average_score: Option<i32>,
    season: Option<String>,
    season_year: Option<i32>,
    start_date: Option<AniListFuzzyDate>,
    end_date: Option<AniListFuzzyDate>,
    next_airing_episode: Option<AniListNextAiring>,
    description: Option<String>,
    #[serde(default)]
    genres: Vec<String>,
    #[serde(default)]
    synonyms: Vec<String>,
    title: AniListTitle,
    cover_image: Option<AniListCoverImage>,
    banner_image: Option<String>,
    studios: Option<AniListStudios>,
}

#[derive(Debug, Deserialize)]
struct AniListFuzzyDate {
    year: Option<i32>,
    month: Option<u32>,
    day: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AniListNextAiring {
    episode: u32,
    airing_at: i64,
}

#[derive(Debug, Deserialize)]
struct AniListTitle {
    romaji: Option<String>,
    english: Option<String>,
    native: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AniListCoverImage {
    extra_large: Option<String>,
    large: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AniListStudios {
    #[serde(default)]
    nodes: Vec<AniListStudioNode>,
}

#[derive(Debug, Deserialize)]
struct AniListStudioNode {
    name: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::test_http::{spawn_mock_server, MockResponse};

    #[test]
    fn anilist_statuses_map_cleanly_to_mal_five_buckets() {
        assert_eq!(map_status("CURRENT"), AnimeStatus::Watching);
        assert_eq!(map_status("REPEATING"), AnimeStatus::Watching);
        assert_eq!(map_status("COMPLETED"), AnimeStatus::Completed);
        assert_eq!(map_status("PAUSED"), AnimeStatus::OnHold);
        assert_eq!(map_status("DROPPED"), AnimeStatus::Dropped);
        assert_eq!(map_status("PLANNING"), AnimeStatus::PlanToWatch);
        assert_eq!(to_anilist_status(AnimeStatus::OnHold), "PAUSED");
        assert_eq!(to_anilist_status(AnimeStatus::PlanToWatch), "PLANNING");
    }

    #[test]
    fn anilist_authorize_url_matches_implicit_flow_and_extracts_pin_token() {
        let url = authorize_url("9876");
        assert!(url.contains("client_id=9876"));
        assert!(url.contains("response_type=token"));

        assert_eq!(extract_bearer_token("  Bearer eyJabc  ").unwrap(), "eyJabc");
        assert_eq!(
            extract_bearer_token(
                "https://anilist.co/api/v2/oauth/pin#access_token=eyJxyz&token_type=Bearer"
            )
            .unwrap(),
            "eyJxyz"
        );
    }

    #[tokio::test]
    async fn anilist_verify_token_parses_collection_pushes_searches_and_deletes() {
        let (endpoint, requests) = spawn_mock_server(|req| {
            let body: serde_json::Value = serde_json::from_str(&req.body).unwrap();
            let q = body["query"].as_str().unwrap_or("");
            if q.contains("Viewer") {
                MockResponse::json(200, r#"{"data":{"Viewer":{"id":42,"name":"Bugra"}}}"#)
            } else if q.contains("MediaListCollection") {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": {
                            "MediaListCollection": {
                                "lists": [{
                                    "entries": [{
                                        "id": 777,
                                        "status": "PAUSED",
                                        "score": 8.5,
                                        "progress": 4,
                                        "notes": "Paused halfway",
                                        "updatedAt": 1700000000,
                                        "media": {
                                            "id": 154587,
                                            "idMal": 52991,
                                            "episodes": 28,
                                            "season": "FALL",
                                            "seasonYear": 2023,
                                            "description": "Elf mage",
                                            "genres": ["Adventure", "Drama"],
                                            "synonyms": ["Frieren"],
                                            "title": {
                                                "romaji": "Sousou no Frieren",
                                                "english": "Frieren: Beyond Journey's End",
                                                "native": "葬送のフリーレン"
                                            },
                                            "coverImage": { "extraLarge": "https://cdn/cover.jpg", "large": null },
                                            "bannerImage": "https://cdn/banner.jpg",
                                            "studios": { "nodes": [{ "name": "Madhouse" }] }
                                        }
                                    }]
                                }]
                            }
                        }
                    })
                    .to_string(),
                )
            } else if q.contains("SaveMediaListEntry") {
                assert!(q.contains("scoreRaw: $scoreRaw"));
                assert_eq!(body["variables"]["scoreRaw"].as_i64(), Some(90));
                assert!(body["variables"].get("score").is_none());
                MockResponse::json(200, r#"{"data":{"SaveMediaListEntry":{"id":777}}}"#)
            } else if q.contains("MediaList(") {
                MockResponse::json(200, r#"{"data":{"MediaList":{"id":777}}}"#)
            } else if q.contains("DeleteMediaListEntry") {
                MockResponse::json(200, r#"{"data":{"DeleteMediaListEntry":{"deleted":true}}}"#)
            } else if q.contains("Page(") {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": {
                            "Page": {
                                "media": [{
                                    "id": 154587,
                                    "idMal": 52991,
                                    "episodes": 28,
                                    "averageScore": 92,
                                    "season": "FALL",
                                    "seasonYear": 2023,
                                    "description": "Elf mage",
                                    "genres": ["Adventure"],
                                    "title": {
                                        "romaji": "Sousou no Frieren",
                                        "english": "Frieren: Beyond Journey's End",
                                        "native": "葬送のフリーレン"
                                    },
                                    "coverImage": { "extraLarge": "https://cdn/cover.jpg", "large": null },
                                    "bannerImage": "https://cdn/banner.jpg",
                                    "studios": { "nodes": [{ "name": "Madhouse" }] }
                                }]
                            }
                        }
                    })
                    .to_string(),
                )
            } else {
                MockResponse::json(400, "{}")
            }
        })
        .await;

        let store = TokenStore::in_memory();
        let saved = verify_and_save_token("al-jwt", &endpoint, &store)
            .await
            .unwrap();
        assert_eq!(saved.user_id, 42);
        assert_eq!(saved.username, "Bugra");

        let provider = AniListProvider::with_endpoint(store, endpoint);
        assert!(provider.is_authenticated());
        assert_eq!(provider.authenticated_username().as_deref(), Some("Bugra"));

        let list = provider.fetch_user_list().await.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].status, AnimeStatus::OnHold);
        assert_eq!(list[0].score, 8.5);
        assert_eq!(list[0].banner_url.as_deref(), Some("https://cdn/banner.jpg"));

        provider
            .push_entry(&PendingSyncOp {
                id: 1,
                service: ServiceKind::AniList,
                service_id: "154587".into(),
                episodes_watched: Some(5),
                status: Some(AnimeStatus::Watching),
                score: Some(9.0),
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: 100,
            })
            .await
            .unwrap();

        let search = provider.search_anime("Frieren").await.unwrap();
        assert_eq!(search.len(), 1);
        assert_eq!(search[0].score, Some(9.2));

        let season = provider
            .fetch_season(&SeasonQuery {
                year: 2023,
                season: "fall".into(),
                page: None,
            })
            .await
            .unwrap();
        assert_eq!(season.items.len(), 1);

        provider.delete_entry("154587").await.unwrap();
        assert_eq!(requests.lock().unwrap().len(), 7);
    }

    #[tokio::test]
    async fn anilist_push_entry_sends_score_raw_scaled_0_to_100() {
        let (endpoint, requests) = spawn_mock_server(|_req| {
            MockResponse::json(200, r#"{"data":{"SaveMediaListEntry":{"id":777}}}"#)
        })
        .await;

        let store = TokenStore::in_memory();
        store
            .save_json(
                ServiceKind::AniList,
                &AniListTokens {
                    access_token: "al-jwt".into(),
                    user_id: 42,
                    username: "Bugra".into(),
                },
            )
            .unwrap();
        let provider = AniListProvider::with_endpoint(store, endpoint);

        provider
            .push_entry(&PendingSyncOp {
                id: 1,
                service: ServiceKind::AniList,
                service_id: "154587".into(),
                episodes_watched: Some(5),
                status: Some(AnimeStatus::Watching),
                score: Some(9.0),
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: 100,
            })
            .await
            .unwrap();

        let captured = requests.lock().unwrap();
        assert_eq!(captured.len(), 1);
        let payload: serde_json::Value = serde_json::from_str(&captured[0].body).unwrap();
        let query = payload["query"].as_str().unwrap();
        assert!(query.contains("$scoreRaw: Int"));
        assert!(query.contains("scoreRaw: $scoreRaw"));
        assert_eq!(payload["variables"]["scoreRaw"].as_i64(), Some(90));
        assert!(payload["variables"].get("score").is_none());
    }

    #[test]
    fn anilist_maps_airing_status_dates_and_client_id_resolution() {
        assert_eq!(resolve_client_id(Some("  12345 ")).as_deref(), Some("12345"));
        assert_eq!(map_airing_status("RELEASING"), Some(AiringStatus::CurrentlyAiring));
        assert_eq!(map_airing_status("FINISHED"), Some(AiringStatus::FinishedAiring));
        assert_eq!(map_airing_status("NOT_YET_RELEASED"), Some(AiringStatus::NotYetAired));
        assert_eq!(map_airing_status("CANCELLED"), None);

        assert_eq!(
            format_fuzzy_date(Some(&AniListFuzzyDate {
                year: Some(2026),
                month: Some(4),
                day: Some(5)
            }))
            .as_deref(),
            Some("2026-04-05")
        );
        assert_eq!(
            format_fuzzy_date(Some(&AniListFuzzyDate {
                year: Some(2026),
                month: Some(4),
                day: None
            }))
            .as_deref(),
            Some("2026-04")
        );
        assert_eq!(
            format_fuzzy_date(Some(&AniListFuzzyDate {
                year: None,
                month: Some(4),
                day: Some(5)
            })),
            None
        );
    }

    #[test]
    fn parse_anilist_relations_data_maps_mal_urls_and_sorts_by_relation_priority() {
        let data = serde_json::json!({
            "Media": {
                "relations": {
                    "edges": [
                        {
                            "relationType": "ADAPTATION",
                            "node": {
                                "id": 40892,
                                "idMal": 10892,
                                "type": "MANGA",
                                "title": { "romaji": "Full Metal Panic!" }
                            }
                        },
                        {
                            "relationType": "SEQUEL",
                            "node": {
                                "id": 73,
                                "idMal": 73,
                                "type": "ANIME",
                                "title": { "romaji": "Full Metal Panic! The Second Raid" }
                            }
                        },
                        {
                            "relationType": "SIDE_STORY",
                            "node": {
                                "id": 72,
                                "idMal": 72,
                                "type": "ANIME",
                                "title": { "romaji": "Full Metal Panic? Fumoffu" }
                            }
                        }
                    ]
                }
            }
        });

        let items = parse_anilist_relations_data(&data);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].relation, "Sequel");
        assert_eq!(items[0].mal_id, 73);
        assert_eq!(items[0].url, "https://myanimelist.net/anime/73");
        assert_eq!(items[1].relation, "Side Story");
        assert_eq!(items[2].relation, "Adaptation");
        assert_eq!(items[2].media_type, "manga");
        assert_eq!(items[2].url, "https://myanimelist.net/manga/10892");
    }

    #[tokio::test]
    async fn anilist_discover_top_and_season_forward_page_and_parse_page_info() {
        let (endpoint, requests) = spawn_mock_server(|req| {
            let body: serde_json::Value = serde_json::from_str(&req.body).unwrap();
            let page = body["variables"]["page"].as_u64().unwrap_or(1);
            let is_manga = body["query"].as_str().unwrap_or("").contains("type: MANGA");
            if is_manga {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": {
                            "Page": {
                                "pageInfo": {
                                    "currentPage": page,
                                    "lastPage": 5,
                                    "hasNextPage": page < 5
                                },
                                "media": [{
                                    "id": 30002,
                                    "idMal": 2,
                                    "status": "RELEASING",
                                    "format": "MANGA",
                                    "chapters": 380,
                                    "volumes": 42,
                                    "averageScore": 94,
                                    "genres": ["Action", "Fantasy"],
                                    "title": { "romaji": "Berserk", "english": "Berserk", "native": "ベルセルク" },
                                    "coverImage": { "large": "https://img/berserk.jpg" },
                                    "staff": { "nodes": [{ "name": { "full": "Kentaro Miura" } }] }
                                }]
                            }
                        }
                    })
                    .to_string(),
                )
            } else {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": {
                            "Page": {
                                "pageInfo": {
                                    "currentPage": page,
                                    "lastPage": 4,
                                    "hasNextPage": page < 4
                                },
                                "media": [{
                                    "id": 154587,
                                    "idMal": 52991,
                                    "status": "FINISHED",
                                    "episodes": 28,
                                    "averageScore": 91,
                                    "season": "FALL",
                                    "seasonYear": 2023,
                                    "genres": ["Fantasy"],
                                    "title": { "romaji": "Sousou no Frieren", "english": "Frieren", "native": "葬送のフリーレン" },
                                    "coverImage": { "large": "https://img/frieren.jpg" },
                                    "studios": { "nodes": [{ "name": "Madhouse" }] }
                                }]
                            }
                        }
                    })
                    .to_string(),
                )
            }
        })
        .await;

        let client = reqwest::Client::new();

        let top_anime = fetch_public_top_anime(
            &client,
            &endpoint,
            TopAnimeCategory::TopRated,
            2,
            ServiceKind::MyAnimeList,
        )
        .await
        .unwrap();
        assert_eq!(top_anime.items.len(), 1);
        assert_eq!(top_anime.current_page, 2);
        assert_eq!(top_anime.per_page, 30);
        assert!(top_anime.has_next_page);
        assert_eq!(top_anime.last_page, Some(4));

        let top_manga = fetch_public_top_manga(
            &client,
            &endpoint,
            TopMangaCategory::TopRated,
            5,
            ServiceKind::MyAnimeList,
        )
        .await
        .unwrap();
        assert_eq!(top_manga.items.len(), 1);
        assert_eq!(top_manga.current_page, 5);
        assert!(!top_manga.has_next_page);
        assert_eq!(top_manga.last_page, Some(5));

        let season_page = fetch_public_season(
            &client,
            &endpoint,
            &SeasonQuery {
                year: 2023,
                season: "fall".into(),
                page: Some(3),
            },
            ServiceKind::MyAnimeList,
        )
        .await
        .unwrap();
        assert_eq!(season_page.current_page, 3);
        assert!(season_page.has_next_page);
        assert_eq!(season_page.last_page, Some(4));

        let captured = requests.lock().unwrap();
        let pages: Vec<u64> = captured
            .iter()
            .map(|r| {
                let v: serde_json::Value = serde_json::from_str(&r.body).unwrap();
                v["variables"]["page"].as_u64().unwrap()
            })
            .collect();
        assert_eq!(pages, vec![2, 5, 3]);
    }

    #[test]
    fn parse_anilist_characters_data_sorts_main_first_and_extracts_seiyuu() {
        let data = serde_json::json!({
            "Media": {
                "characters": {
                    "edges": [
                        {
                            "role": "SUPPORTING",
                            "node": {
                                "id": 200,
                                "name": { "full": "Heiter" },
                                "image": { "medium": "https://img/heiter.jpg" }
                            },
                            "voiceActors": [
                                {
                                    "id": 900,
                                    "name": { "full": "Hiroki Touchi" },
                                    "image": { "medium": "https://img/touchi.jpg" }
                                }
                            ]
                        },
                        {
                            "role": "MAIN",
                            "node": {
                                "id": 100,
                                "name": { "full": "Frieren" },
                                "image": { "medium": "https://img/frieren.png" }
                            },
                            "voiceActors": [
                                {
                                    "id": 800,
                                    "name": { "full": "Atsumi Tanezaki" },
                                    "image": { "medium": "https://img/tanezaki.jpg" }
                                }
                            ]
                        },
                        {
                            "role": "MAIN",
                            "node": {
                                "id": 100,
                                "name": { "full": "Frieren Duplicate" }
                            },
                            "voiceActors": []
                        }
                    ]
                }
            }
        });

        let items = parse_anilist_characters_data(&data);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].name, "Frieren");
        assert_eq!(items[0].role, "Main");
        assert_eq!(items[0].voice_actor_name.as_deref(), Some("Atsumi Tanezaki"));
        assert_eq!(items[0].voice_actor_mal_id, Some(800));
        assert_eq!(items[1].name, "Heiter");
        assert_eq!(items[1].role, "Supporting");
        assert_eq!(items[1].voice_actor_name.as_deref(), Some("Hiroki Touchi"));
    }

    #[tokio::test]
    async fn fetch_public_anime_characters_by_mal_id_queries_graphql_and_parses_edges() {
        let (endpoint, requests) = spawn_mock_server(|_req| {
            MockResponse::json(
                200,
                serde_json::json!({
                    "data": {
                        "Media": {
                            "characters": {
                                "edges": [
                                    {
                                        "role": "MAIN",
                                        "node": {
                                            "id": 176754,
                                            "name": { "full": "Frieren" },
                                            "image": { "medium": "https://s4.anilist.co/frieren.png" }
                                        },
                                        "voiceActors": [
                                            {
                                                "id": 112215,
                                                "name": { "full": "Atsumi Tanezaki" },
                                                "image": { "medium": "https://s4.anilist.co/tanezaki.jpg" }
                                            }
                                        ]
                                    }
                                ]
                            }
                        }
                    }
                })
                .to_string(),
            )
        })
        .await;

        let client = reqwest::Client::new();
        let items = fetch_public_anime_characters_by_mal_id(&client, &endpoint, 52991)
            .await
            .unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].character_mal_id, 176754);
        assert_eq!(items[0].name, "Frieren");
        assert_eq!(items[0].role, "Main");
        assert_eq!(items[0].voice_actor_name.as_deref(), Some("Atsumi Tanezaki"));

        let captured = requests.lock().unwrap();
        assert_eq!(captured.len(), 1);
        let body: serde_json::Value = serde_json::from_str(&captured[0].body).unwrap();
        assert_eq!(body["variables"]["idMal"].as_i64(), Some(52991));
    }
}
