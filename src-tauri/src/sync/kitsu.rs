use std::collections::HashMap;

use anyhow::{anyhow, bail, Context, Result};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::models::{
    AiringStatus, AnimeEntry, AnimeStatus, CatalogAnime, CatalogPage, PendingSyncOp, SeasonQuery,
    ServiceKind,
};
use crate::sync::{build_http_client, ensure_success, SyncProvider, TokenStore};

pub const KITSU_TOKEN_URL: &str = "https://kitsu.io/api/oauth/token";
pub const KITSU_API_BASE: &str = "https://kitsu.io/api/edge";

const JSON_API_MEDIA_TYPE: &str = "application/vnd.api+json";
const TOKEN_REFRESH_SKEW_SECS: i64 = 60;

/// Persisted Kitsu OAuth2 credentials and resolved user identity.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KitsuTokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    pub user_id: String,
    pub username: String,
}

/// Maps a Kitsu library entry status string into the 5-bucket MAL status enum.
pub fn map_status(raw: &str) -> AnimeStatus {
    match raw.trim().to_ascii_lowercase().as_str() {
        "current" => AnimeStatus::Watching,
        "completed" => AnimeStatus::Completed,
        "on_hold" => AnimeStatus::OnHold,
        "dropped" => AnimeStatus::Dropped,
        "planned" => AnimeStatus::PlanToWatch,
        _ => AnimeStatus::PlanToWatch,
    }
}

/// Converts a unified `AnimeStatus` to Kitsu's status string.
pub fn to_kitsu_status(status: AnimeStatus) -> &'static str {
    match status {
        AnimeStatus::Watching => "current",
        AnimeStatus::Completed => "completed",
        AnimeStatus::OnHold => "on_hold",
        AnimeStatus::Dropped => "dropped",
        AnimeStatus::PlanToWatch => "planned",
    }
}

/// Authenticates with Kitsu using OAuth2 `grant_type=password` and resolves the user's profile.
pub async fn login_with_password(username: &str, password: &str) -> Result<KitsuTokens> {
    login_with_password_at(username, password, KITSU_TOKEN_URL, KITSU_API_BASE).await
}

/// Authenticates against custom Kitsu token and REST endpoints (useful for unit tests).
pub async fn login_with_password_at(
    username: &str,
    password: &str,
    token_url: &str,
    api_base: &str,
) -> Result<KitsuTokens> {
    let user = username.trim();
    if user.is_empty() || password.is_empty() {
        bail!("Kitsu username and password are required");
    }

    let client = build_http_client();
    let resp = client
        .post(token_url)
        .form(&[
            ("grant_type", "password"),
            ("username", user),
            ("password", password),
        ])
        .send()
        .await
        .context("Kitsu OAuth login request failed")?;
    let resp = ensure_success(resp, "Kitsu OAuth login").await?;
    let tok: KitsuTokenResponse = resp
        .json()
        .await
        .context("failed to parse Kitsu token response")?;

    let self_url = format!("{}/users?filter[self]=true", api_base.trim_end_matches('/'));
    let user_resp = client
        .get(&self_url)
        .header("Accept", JSON_API_MEDIA_TYPE)
        .bearer_auth(&tok.access_token)
        .send()
        .await
        .context("Kitsu self-user lookup failed")?;
    let user_resp = ensure_success(user_resp, "Kitsu self-user lookup").await?;
    let user_doc: KitsuUserDoc = user_resp
        .json()
        .await
        .context("failed to parse Kitsu self-user JSON")?;

    let profile = user_doc
        .data
        .into_iter()
        .next()
        .ok_or_else(|| anyhow!("Kitsu self-user response returned no user"))?;
    let resolved_name = profile
        .attributes
        .name
        .or(profile.attributes.slug)
        .unwrap_or_else(|| user.to_string());

    Ok(KitsuTokens {
        access_token: tok.access_token,
        refresh_token: tok.refresh_token,
        expires_at: Utc::now().timestamp() + tok.expires_in,
        user_id: profile.id,
        username: resolved_name,
    })
}

/// Kitsu JSON:API v1 `SyncProvider` implementation.
#[derive(Debug, Clone)]
pub struct KitsuProvider {
    client: reqwest::Client,
    token_store: TokenStore,
    api_base: String,
    token_url: String,
}

impl KitsuProvider {
    /// Creates a `KitsuProvider` targeting production Kitsu endpoints.
    pub fn new(token_store: TokenStore) -> Self {
        Self::with_endpoints(token_store, KITSU_API_BASE, KITSU_TOKEN_URL)
    }

    /// Creates a `KitsuProvider` targeting custom endpoints (useful for tests).
    pub fn with_endpoints(
        token_store: TokenStore,
        api_base: impl Into<String>,
        token_url: impl Into<String>,
    ) -> Self {
        Self {
            client: build_http_client(),
            token_store,
            api_base: api_base.into().trim_end_matches('/').to_string(),
            token_url: token_url.into(),
        }
    }

    fn load_tokens(&self) -> Option<KitsuTokens> {
        self.token_store
            .load_json::<KitsuTokens>(ServiceKind::Kitsu)
            .ok()
            .flatten()
    }

    async fn valid_tokens(&self) -> Result<KitsuTokens> {
        let tokens = self
            .token_store
            .load_json::<KitsuTokens>(ServiceKind::Kitsu)?
            .ok_or_else(|| anyhow!("Kitsu is not authenticated"))?;

        let now = Utc::now().timestamp();
        if tokens.expires_at > now + TOKEN_REFRESH_SKEW_SECS {
            return Ok(tokens);
        }

        if let Some(refreshed) = self.try_refresh_tokens(&tokens).await? {
            return Ok(refreshed);
        }
        Ok(tokens)
    }

    async fn try_refresh_tokens(&self, current: &KitsuTokens) -> Result<Option<KitsuTokens>> {
        if current.refresh_token.trim().is_empty() {
            return Ok(None);
        }
        let resp = self
            .client
            .post(&self.token_url)
            .form(&[
                ("grant_type", "refresh_token"),
                ("refresh_token", current.refresh_token.as_str()),
            ])
            .send()
            .await
            .context("Kitsu token refresh request failed")?;
        if !resp.status().is_success() {
            return Ok(None);
        }
        let payload: KitsuTokenResponse = resp
            .json()
            .await
            .context("failed to parse Kitsu refresh response")?;
        let refreshed = KitsuTokens {
            access_token: payload.access_token,
            refresh_token: payload.refresh_token,
            expires_at: Utc::now().timestamp() + payload.expires_in,
            user_id: current.user_id.clone(),
            username: current.username.clone(),
        };
        self.token_store.save_json(ServiceKind::Kitsu, &refreshed)?;
        Ok(Some(refreshed))
    }

    async fn send_authed_raw<F>(&self, build: F, context: &str) -> Result<reqwest::Response>
    where
        F: Fn(&reqwest::Client, &KitsuTokens) -> reqwest::RequestBuilder,
    {
        let tokens = self.valid_tokens().await?;
        let resp = build(&self.client, &tokens)
            .header("Accept", JSON_API_MEDIA_TYPE)
            .send()
            .await
            .with_context(|| format!("{context} request failed"))?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            if let Some(refreshed) = self.try_refresh_tokens(&tokens).await? {
                return build(&self.client, &refreshed)
                    .header("Accept", JSON_API_MEDIA_TYPE)
                    .send()
                    .await
                    .with_context(|| format!("{context} retry request failed"));
            }
        }
        Ok(resp)
    }

    async fn send_authed_with_refresh<F>(
        &self,
        build: F,
        context: &str,
    ) -> Result<reqwest::Response>
    where
        F: Fn(&reqwest::Client, &KitsuTokens) -> reqwest::RequestBuilder,
    {
        let resp = self.send_authed_raw(build, context).await?;
        ensure_success(resp, context).await
    }

    async fn find_library_entry_id(&self, user_id: &str, anime_id: &str) -> Result<Option<String>> {
        let mut url = Url::parse(&format!("{}/library-entries", self.api_base))?;
        url.query_pairs_mut()
            .append_pair("filter[userId]", user_id)
            .append_pair("filter[animeId]", anime_id);

        let resp = self
            .send_authed_with_refresh(
                |c, tok| c.get(url.as_str()).bearer_auth(&tok.access_token),
                "Kitsu library entry lookup",
            )
            .await?;
        let doc: KitsuIdListDoc = resp
            .json()
            .await
            .context("failed to parse Kitsu library entry lookup")?;
        Ok(doc.data.into_iter().next().map(|r| r.id))
    }
}

#[async_trait]
impl SyncProvider for KitsuProvider {
    fn kind(&self) -> ServiceKind {
        ServiceKind::Kitsu
    }

    fn is_authenticated(&self) -> bool {
        self.load_tokens()
            .is_some_and(|t| !t.access_token.trim().is_empty())
    }

    fn authenticated_username(&self) -> Option<String> {
        self.load_tokens().map(|t| t.username)
    }

    async fn fetch_user_list(&self) -> Result<Vec<AnimeEntry>> {
        let tokens = self.valid_tokens().await?;
        let mut url = Url::parse(&format!("{}/library-entries", self.api_base))?;
        url.query_pairs_mut()
            .append_pair("filter[userId]", &tokens.user_id)
            .append_pair("filter[kind]", "anime")
            .append_pair("include", "anime,anime.genres,anime.mappings")
            .append_pair("page[limit]", "500");

        let mut next_url = Some(url.to_string());
        let mut entries = Vec::new();

        while let Some(page_url) = next_url {
            let resp = self
                .send_authed_with_refresh(
                    |c, tok| c.get(&page_url).bearer_auth(&tok.access_token),
                    "Kitsu library list",
                )
                .await?;
            let doc: JsonApiDoc = resp
                .json()
                .await
                .context("failed to parse Kitsu library list JSON")?;
            let index = IncludedIndex::from_resources(&doc.included);

            for item in doc.data {
                if let Some(entry) = map_library_item_to_entry(item, &index) {
                    entries.push(entry);
                }
            }
            next_url = doc.links.and_then(|l| l.next);
        }

        Ok(entries)
    }

    async fn push_entry(&self, op: &PendingSyncOp) -> Result<()> {
        let tokens = self.valid_tokens().await?;
        let existing_id = self
            .find_library_entry_id(&tokens.user_id, &op.service_id)
            .await?;

        let mut attrs = serde_json::Map::new();
        if let Some(status) = op.status {
            attrs.insert(
                "status".to_string(),
                serde_json::json!(to_kitsu_status(status)),
            );
        } else if existing_id.is_none() {
            attrs.insert("status".to_string(), serde_json::json!("planned"));
        }
        if let Some(progress) = op.episodes_watched {
            attrs.insert("progress".to_string(), serde_json::json!(progress));
        }
        if let Some(score) = op.score {
            if score <= 0.0 {
                attrs.insert("ratingTwenty".to_string(), serde_json::Value::Null);
            } else {
                let rating_twenty = (score * 2.0).round().clamp(2.0, 20.0) as u32;
                attrs.insert("ratingTwenty".to_string(), serde_json::json!(rating_twenty));
            }
        }
        if let Some(ref notes) = op.notes {
            attrs.insert("notes".to_string(), serde_json::json!(notes));
        }

        if let Some(entry_id) = existing_id {
            if attrs.is_empty() {
                return Ok(());
            }
            let body = serde_json::json!({
                "data": {
                    "id": entry_id,
                    "type": "libraryEntries",
                    "attributes": serde_json::Value::Object(attrs),
                }
            });
            let url = format!("{}/library-entries/{entry_id}", self.api_base);
            self.send_authed_with_refresh(
                |c, tok| {
                    c.patch(&url)
                        .bearer_auth(&tok.access_token)
                        .header("Content-Type", JSON_API_MEDIA_TYPE)
                        .json(&body)
                },
                "Kitsu update library entry",
            )
            .await?;
        } else {
            let body = serde_json::json!({
                "data": {
                    "type": "libraryEntries",
                    "attributes": serde_json::Value::Object(attrs),
                    "relationships": {
                        "user": { "data": { "type": "users", "id": tokens.user_id } },
                        "anime": { "data": { "type": "anime", "id": op.service_id } }
                    }
                }
            });
            let url = format!("{}/library-entries", self.api_base);
            self.send_authed_with_refresh(
                |c, tok| {
                    c.post(&url)
                        .bearer_auth(&tok.access_token)
                        .header("Content-Type", JSON_API_MEDIA_TYPE)
                        .json(&body)
                },
                "Kitsu create library entry",
            )
            .await?;
        }

        Ok(())
    }

    async fn delete_entry(&self, service_id: &str) -> Result<()> {
        let tokens = self.valid_tokens().await?;
        let Some(entry_id) = self
            .find_library_entry_id(&tokens.user_id, service_id)
            .await?
        else {
            return Ok(());
        };

        let url = format!("{}/library-entries/{entry_id}", self.api_base);
        let resp = self
            .send_authed_raw(
                |c, tok| c.delete(&url).bearer_auth(&tok.access_token),
                "Kitsu delete library entry",
            )
            .await?;
        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(());
        }
        ensure_success(resp, "Kitsu delete library entry").await?;
        Ok(())
    }

    async fn search_anime(&self, query: &str) -> Result<Vec<CatalogAnime>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let mut url = Url::parse(&format!("{}/anime", self.api_base))?;
        url.query_pairs_mut()
            .append_pair("filter[text]", trimmed)
            .append_pair("include", "genres,mappings")
            .append_pair("page[limit]", "20");

        let resp = self
            .client
            .get(url)
            .header("Accept", JSON_API_MEDIA_TYPE)
            .send()
            .await
            .context("Kitsu anime search request failed")?;
        let resp = ensure_success(resp, "Kitsu anime search").await?;
        let doc: JsonApiDoc = resp
            .json()
            .await
            .context("failed to parse Kitsu anime search JSON")?;
        let index = IncludedIndex::from_resources(&doc.included);
        Ok(doc
            .data
            .into_iter()
            .map(|r| map_anime_to_catalog(&r, &index))
            .collect())
    }

    async fn fetch_season(&self, query: &SeasonQuery) -> Result<CatalogPage<CatalogAnime>> {
        const KITSU_SEASON_PER_PAGE: u32 = 20;
        let current_page = query.page.unwrap_or(1).max(1);
        let offset = (current_page - 1) * KITSU_SEASON_PER_PAGE;
        let season = normalize_kitsu_season(&query.season)?;
        let mut url = Url::parse(&format!("{}/anime", self.api_base))?;
        url.query_pairs_mut()
            .append_pair("filter[season]", season)
            .append_pair("filter[seasonYear]", &query.year.to_string())
            .append_pair("include", "genres,mappings")
            .append_pair("sort", "-userCount")
            .append_pair("page[limit]", &KITSU_SEASON_PER_PAGE.to_string())
            .append_pair("page[offset]", &offset.to_string());

        let resp = self
            .client
            .get(url)
            .header("Accept", JSON_API_MEDIA_TYPE)
            .send()
            .await
            .context("Kitsu season request failed")?;
        let resp = ensure_success(resp, "Kitsu season").await?;
        let doc: JsonApiDoc = resp
            .json()
            .await
            .context("failed to parse Kitsu season JSON")?;
        let has_next_page = doc.links.as_ref().and_then(|l| l.next.as_ref()).is_some();
        let index = IncludedIndex::from_resources(&doc.included);
        let items = doc
            .data
            .into_iter()
            .map(|r| map_anime_to_catalog(&r, &index))
            .collect();
        Ok(CatalogPage {
            items,
            current_page,
            per_page: KITSU_SEASON_PER_PAGE,
            has_next_page,
            last_page: if has_next_page { None } else { Some(current_page) },
        })
    }
}

fn normalize_kitsu_season(raw: &str) -> Result<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "winter" => Ok("winter"),
        "spring" => Ok("spring"),
        "summer" => Ok("summer"),
        "fall" | "autumn" => Ok("fall"),
        other => bail!("unsupported Kitsu season '{other}'"),
    }
}

struct IncludedIndex<'a> {
    by_key: HashMap<(&'a str, &'a str), &'a JsonApiResource>,
}

impl<'a> IncludedIndex<'a> {
    fn from_resources(resources: &'a [JsonApiResource]) -> Self {
        let mut by_key = HashMap::with_capacity(resources.len());
        for res in resources {
            by_key.insert((res.kind.as_str(), res.id.as_str()), res);
        }
        Self { by_key }
    }

    fn get(&self, kind: &str, id: &str) -> Option<&'a JsonApiResource> {
        self.by_key.get(&(kind, id)).copied()
    }
}

fn relationship_ids<'a>(res: &'a JsonApiResource, name: &str) -> Vec<&'a str> {
    let Some(rel) = res.relationships.get(name) else {
        return Vec::new();
    };
    let Some(data) = rel.get("data") else {
        return Vec::new();
    };
    if let Some(arr) = data.as_array() {
        arr.iter()
            .filter_map(|item| item.get("id").and_then(|v| v.as_str()))
            .collect()
    } else if let Some(id) = data.get("id").and_then(|v| v.as_str()) {
        vec![id]
    } else {
        Vec::new()
    }
}

fn map_library_item_to_entry(item: JsonApiResource, index: &IncludedIndex<'_>) -> Option<AnimeEntry> {
    let anime_id = relationship_ids(&item, "anime").into_iter().next()?;
    let anime = index.get("anime", anime_id)?;
    let lib_attrs: KitsuLibraryAttrs = serde_json::from_value(item.attributes.clone()).ok()?;
    let catalog = map_anime_to_catalog(anime, index);
    let anime_attrs: KitsuAnimeAttrs =
        serde_json::from_value(anime.attributes.clone()).unwrap_or_default();

    let mut synonyms = anime_attrs.abbreviated_titles;
    if let Some(romaji) = non_empty(anime_attrs.titles.en_jp) {
        if romaji != catalog.title && !synonyms.contains(&romaji) {
            synonyms.push(romaji);
        }
    }

    let updated_at = lib_attrs
        .updated_at
        .as_deref()
        .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
        .map(|dt| dt.timestamp())
        .unwrap_or_else(|| Utc::now().timestamp());

    Some(AnimeEntry {
        id: 0,
        service: ServiceKind::Kitsu,
        service_id: catalog.service_id,
        mal_id: catalog.mal_id,
        title: catalog.title,
        title_english: catalog.title_english,
        title_native: non_empty(anime_attrs.titles.ja_jp),
        synonyms,
        status: map_status(lib_attrs.status.as_deref().unwrap_or("planned")),
        episodes_watched: lib_attrs.progress.unwrap_or(0),
        episodes_total: catalog.episodes_total,
        score: lib_attrs.rating_twenty.map(|r| r as f32 / 2.0).unwrap_or(0.0),
        mean_score: catalog.score.filter(|&s| s > 0.0),
        synopsis: catalog.synopsis,
        genres: catalog.genres,
        studio: None,
        season: catalog.season,
        season_year: catalog.season_year,
        cover_url: catalog.cover_url,
        banner_url: catalog.banner_url,
        local_episodes: Vec::new(),
        notes: non_empty(lib_attrs.notes),
        updated_at,
        airing_status: catalog.airing_status,
        start_date: catalog.start_date,
        end_date: catalog.end_date,
        next_airing_episode: None,
        next_airing_at: None,
        is_rewatching: false,
        num_times_rewatched: 0,
        user_finish_date: None,
    })
}

fn map_anime_to_catalog(anime: &JsonApiResource, index: &IncludedIndex<'_>) -> CatalogAnime {
    let attrs: KitsuAnimeAttrs =
        serde_json::from_value(anime.attributes.clone()).unwrap_or_default();

    let genres = relationship_ids(anime, "genres")
        .into_iter()
        .filter_map(|id| index.get("genres", id))
        .filter_map(|g| g.attributes.get("name").and_then(|v| v.as_str()))
        .map(ToString::to_string)
        .collect();

    let mal_id = relationship_ids(anime, "mappings")
        .into_iter()
        .filter_map(|id| index.get("mappings", id))
        .find_map(|m| {
            let site = m.attributes.get("externalSite")?.as_str()?;
            if site == "myanimelist/anime" {
                m.attributes
                    .get("externalId")?
                    .as_str()?
                    .parse::<i64>()
                    .ok()
            } else {
                None
            }
        });

    let (season_year, season) = parse_start_date_season(attrs.start_date.as_deref());
    let cover_url = attrs
        .poster_image
        .and_then(|p| p.large.or(p.original).or(p.medium));
    let banner_url = attrs.cover_image.and_then(|c| c.large.or(c.original));
    let title = non_empty(attrs.canonical_title)
        .or_else(|| non_empty(attrs.titles.en_jp.clone()))
        .or_else(|| non_empty(attrs.titles.en.clone()))
        .unwrap_or_else(|| "Untitled".to_string());
    let score = attrs
        .average_rating
        .as_deref()
        .and_then(|s| s.parse::<f32>().ok())
        .map(|pct| pct / 10.0);

    let airing_status = attrs.status.as_deref().and_then(map_kitsu_airing_status);

    CatalogAnime {
        service: ServiceKind::Kitsu,
        service_id: anime.id.clone(),
        mal_id,
        title,
        title_english: non_empty(attrs.titles.en),
        synopsis: non_empty(attrs.synopsis),
        episodes_total: attrs.episode_count.filter(|&c| c > 0),
        score,
        genres,
        studio: None,
        season,
        season_year,
        cover_url,
        banner_url,
        airing_status,
        start_date: non_empty(attrs.start_date),
        end_date: non_empty(attrs.end_date),
        next_airing_episode: None,
        next_airing_at: None,
    }
}

fn map_kitsu_airing_status(raw: &str) -> Option<AiringStatus> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "current" => Some(AiringStatus::CurrentlyAiring),
        "finished" => Some(AiringStatus::FinishedAiring),
        "upcoming" | "tba" | "unreleased" => Some(AiringStatus::NotYetAired),
        _ => None,
    }
}

fn parse_start_date_season(start_date: Option<&str>) -> (Option<i32>, Option<String>) {
    let Some(raw) = start_date else {
        return (None, None);
    };
    let mut parts = raw.split('-');
    let year = parts.next().and_then(|y| y.parse::<i32>().ok());
    let season = parts
        .next()
        .and_then(|m| m.parse::<u32>().ok())
        .and_then(|month| match month {
            1..=3 => Some("winter".to_string()),
            4..=6 => Some("spring".to_string()),
            7..=9 => Some("summer".to_string()),
            10..=12 => Some("fall".to_string()),
            _ => None,
        });
    (year, season)
}

fn non_empty(val: Option<String>) -> Option<String> {
    val.and_then(|s| {
        let trimmed = s.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_string())
    })
}

#[derive(Debug, Deserialize)]
struct KitsuTokenResponse {
    access_token: String,
    refresh_token: String,
    expires_in: i64,
}

#[derive(Debug, Deserialize)]
struct KitsuUserDoc {
    #[serde(default)]
    data: Vec<KitsuUserResource>,
}

#[derive(Debug, Deserialize)]
struct KitsuUserResource {
    id: String,
    attributes: KitsuUserAttrs,
}

#[derive(Debug, Deserialize)]
struct KitsuUserAttrs {
    name: Option<String>,
    slug: Option<String>,
}

#[derive(Debug, Deserialize)]
struct KitsuIdListDoc {
    #[serde(default)]
    data: Vec<KitsuIdOnly>,
}

#[derive(Debug, Deserialize)]
struct KitsuIdOnly {
    id: String,
}

#[derive(Debug, Deserialize)]
struct JsonApiDoc {
    #[serde(default)]
    data: Vec<JsonApiResource>,
    #[serde(default)]
    included: Vec<JsonApiResource>,
    links: Option<JsonApiLinks>,
}

#[derive(Debug, Deserialize)]
struct JsonApiLinks {
    next: Option<String>,
}

#[derive(Debug, Deserialize)]
struct JsonApiResource {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    attributes: serde_json::Value,
    #[serde(default)]
    relationships: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KitsuLibraryAttrs {
    status: Option<String>,
    progress: Option<u32>,
    rating_twenty: Option<u32>,
    notes: Option<String>,
    updated_at: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KitsuAnimeAttrs {
    canonical_title: Option<String>,
    #[serde(default)]
    titles: KitsuTitles,
    #[serde(default)]
    abbreviated_titles: Vec<String>,
    synopsis: Option<String>,
    episode_count: Option<u32>,
    average_rating: Option<String>,
    poster_image: Option<KitsuImageSet>,
    cover_image: Option<KitsuImageSet>,
    status: Option<String>,
    start_date: Option<String>,
    end_date: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct KitsuTitles {
    en: Option<String>,
    en_jp: Option<String>,
    ja_jp: Option<String>,
}

#[derive(Debug, Deserialize)]
struct KitsuImageSet {
    medium: Option<String>,
    large: Option<String>,
    original: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::test_http::{spawn_mock_server, MockResponse};

    #[test]
    fn kitsu_statuses_map_cleanly_to_mal_five_buckets() {
        assert_eq!(map_status("current"), AnimeStatus::Watching);
        assert_eq!(map_status("completed"), AnimeStatus::Completed);
        assert_eq!(map_status("on_hold"), AnimeStatus::OnHold);
        assert_eq!(map_status("dropped"), AnimeStatus::Dropped);
        assert_eq!(map_status("planned"), AnimeStatus::PlanToWatch);
        assert_eq!(to_kitsu_status(AnimeStatus::Watching), "current");
        assert_eq!(to_kitsu_status(AnimeStatus::PlanToWatch), "planned");
    }

    #[tokio::test]
    async fn kitsu_login_fetch_push_create_update_search_and_delete_work() {
        let (base_url, requests) = spawn_mock_server(|req| {
            if req.method == "POST" && req.target == "/oauth/token" {
                MockResponse::json(
                    200,
                    r#"{"access_token":"k-acc","refresh_token":"k-ref","expires_in":3600}"#,
                )
            } else if req.method == "GET" && req.target == "/users?filter[self]=true" {
                MockResponse::json(
                    200,
                    r#"{"data":[{"id":"123","attributes":{"name":"Bugra","slug":"bugra"}}]}"#,
                )
            } else if req.method == "GET"
                && req.target.starts_with("/library-entries")
                && req.target.contains("include=")
            {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": [{
                            "id": "9988",
                            "type": "libraryEntries",
                            "attributes": {
                                "status": "current",
                                "progress": 7,
                                "ratingTwenty": 18,
                                "notes": "Great",
                                "updatedAt": "2024-02-01T10:00:00.000Z"
                            },
                            "relationships": {
                                "anime": { "data": { "type": "anime", "id": "46474" } }
                            }
                        }],
                        "included": [
                            {
                                "id": "46474",
                                "type": "anime",
                                "attributes": {
                                    "canonicalTitle": "Sousou no Frieren",
                                    "titles": { "en": "Frieren", "ja_jp": "葬送のフリーレン" },
                                    "abbreviatedTitles": ["Frieren at the Funeral"],
                                    "synopsis": "Elf travels north",
                                    "episodeCount": 28,
                                    "averageRating": "90.0",
                                    "posterImage": { "large": "https://kitsu/poster.jpg" },
                                    "coverImage": { "large": "https://kitsu/banner.jpg" },
                                    "startDate": "2023-09-29"
                                },
                                "relationships": {
                                    "genres": { "data": [{ "type": "genres", "id": "1" }] },
                                    "mappings": { "data": [{ "type": "mappings", "id": "2" }] }
                                }
                            },
                            { "id": "1", "type": "genres", "attributes": { "name": "Adventure" } },
                            { "id": "2", "type": "mappings", "attributes": { "externalSite": "myanimelist/anime", "externalId": "52991" } }
                        ],
                        "links": {}
                    })
                    .to_string(),
                )
            } else if req.method == "GET"
                && req.target.starts_with("/library-entries")
                && req.target.contains("filter%5BanimeId%5D=46474")
            {
                MockResponse::json(200, r#"{"data":[{"id":"9988"}]}"#)
            } else if req.method == "GET"
                && req.target.starts_with("/library-entries")
                && req.target.contains("filter%5BanimeId%5D=99999")
            {
                MockResponse::json(200, r#"{"data":[]}"#)
            } else if req.method == "PATCH" && req.target == "/library-entries/9988" {
                MockResponse::json(200, r#"{"data":{"id":"9988"}}"#)
            } else if req.method == "POST" && req.target == "/library-entries" {
                MockResponse::json(201, r#"{"data":{"id":"10001"}}"#)
            } else if req.method == "DELETE" && req.target == "/library-entries/9988" {
                MockResponse::json(204, "")
            } else if req.method == "GET" && req.target.starts_with("/anime?") {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": [{
                            "id": "46474",
                            "type": "anime",
                            "attributes": {
                                "canonicalTitle": "Sousou no Frieren",
                                "episodeCount": 28,
                                "averageRating": "91.5",
                                "startDate": "2023-09-29"
                            },
                            "relationships": {
                                "mappings": { "data": [{ "type": "mappings", "id": "2" }] }
                            }
                        }],
                        "included": [
                            { "id": "2", "type": "mappings", "attributes": { "externalSite": "myanimelist/anime", "externalId": "52991" } }
                        ]
                    })
                    .to_string(),
                )
            } else {
                MockResponse::json(404, "{}")
            }
        })
        .await;

        let tokens = login_with_password_at(
            "bugra@example.com",
            "secret",
            &format!("{base_url}/oauth/token"),
            &base_url,
        )
        .await
        .unwrap();
        assert_eq!(tokens.user_id, "123");
        assert_eq!(tokens.username, "Bugra");

        let store = TokenStore::in_memory();
        store.save_json(ServiceKind::Kitsu, &tokens).unwrap();

        let provider = KitsuProvider::with_endpoints(
            store,
            base_url.clone(),
            format!("{base_url}/oauth/token"),
        );
        assert!(provider.is_authenticated());
        assert_eq!(provider.authenticated_username().as_deref(), Some("Bugra"));

        let list = provider.fetch_user_list().await.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].service_id, "46474");
        assert_eq!(list[0].mal_id, Some(52991));
        assert_eq!(list[0].score, 9.0);
        assert_eq!(list[0].season.as_deref(), Some("summer"));
        assert_eq!(list[0].season_year, Some(2023));

        // Existing entry -> PATCH
        provider
            .push_entry(&PendingSyncOp {
                id: 1,
                service: ServiceKind::Kitsu,
                service_id: "46474".into(),
                episodes_watched: Some(8),
                status: Some(AnimeStatus::Watching),
                score: Some(9.5),
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: 100,
            })
            .await
            .unwrap();

        // Missing entry -> POST
        provider
            .push_entry(&PendingSyncOp {
                id: 2,
                service: ServiceKind::Kitsu,
                service_id: "99999".into(),
                episodes_watched: Some(1),
                status: None,
                score: None,
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: 101,
            })
            .await
            .unwrap();

        provider.delete_entry("46474").await.unwrap();
        let search = provider.search_anime("Frieren").await.unwrap();
        assert_eq!(search.len(), 1);
        assert_eq!(search[0].mal_id, Some(52991));

        let season = provider
            .fetch_season(&SeasonQuery {
                year: 2023,
                season: "fall".into(),
                page: None,
            })
            .await
            .unwrap();
        assert_eq!(season.items.len(), 1);

        let captured = requests.lock().unwrap();
        assert!(captured.iter().any(|r| r.method == "PATCH" && r.body.contains("\"ratingTwenty\":19")));
        assert!(captured.iter().any(|r| r.method == "POST" && r.target == "/library-entries"));
        assert!(captured.iter().any(|r| r.method == "DELETE" && r.target == "/library-entries/9988"));
    }

    #[test]
    fn kitsu_maps_airing_status_variants() {
        assert_eq!(map_kitsu_airing_status("current"), Some(AiringStatus::CurrentlyAiring));
        assert_eq!(map_kitsu_airing_status("finished"), Some(AiringStatus::FinishedAiring));
        assert_eq!(map_kitsu_airing_status("upcoming"), Some(AiringStatus::NotYetAired));
        assert_eq!(map_kitsu_airing_status("tba"), Some(AiringStatus::NotYetAired));
        assert_eq!(map_kitsu_airing_status("unreleased"), Some(AiringStatus::NotYetAired));
        assert_eq!(map_kitsu_airing_status("unknown"), None);
    }
}
