use anyhow::Result;
use async_trait::async_trait;

use crate::models::{AnimeEntry, CatalogAnime, CatalogPage, PendingSyncOp, SeasonQuery, ServiceKind};
use crate::sync::{anilist, build_http_client, SyncProvider};

/// Offline/local-only provider using public AniList GraphQL for catalog search and seasonal browsing.
#[derive(Debug, Clone)]
pub struct LocalOnlyProvider {
    client: reqwest::Client,
    graphql_url: String,
}

impl Default for LocalOnlyProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalOnlyProvider {
    /// Creates a `LocalOnlyProvider` targeting the public AniList GraphQL endpoint.
    pub fn new() -> Self {
        Self::with_endpoint(anilist::ANILIST_GRAPHQL_URL)
    }

    /// Creates a `LocalOnlyProvider` targeting a custom GraphQL endpoint (useful for tests).
    pub fn with_endpoint(graphql_url: impl Into<String>) -> Self {
        Self {
            client: build_http_client(),
            graphql_url: graphql_url.into(),
        }
    }
}

#[async_trait]
impl SyncProvider for LocalOnlyProvider {
    fn kind(&self) -> ServiceKind {
        ServiceKind::LocalOnly
    }

    fn is_authenticated(&self) -> bool {
        true
    }

    fn authenticated_username(&self) -> Option<String> {
        None
    }

    async fn fetch_user_list(&self) -> Result<Vec<AnimeEntry>> {
        Ok(Vec::new())
    }

    async fn push_entry(&self, _op: &PendingSyncOp) -> Result<()> {
        Ok(())
    }

    async fn delete_entry(&self, _service_id: &str) -> Result<()> {
        Ok(())
    }

    async fn search_anime(&self, query: &str) -> Result<Vec<CatalogAnime>> {
        anilist::search_public_catalog(&self.client, &self.graphql_url, query, ServiceKind::LocalOnly)
            .await
    }

    async fn fetch_season(&self, query: &SeasonQuery) -> Result<CatalogPage<CatalogAnime>> {
        anilist::fetch_public_season(&self.client, &self.graphql_url, query, ServiceKind::LocalOnly)
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::test_http::{spawn_mock_server, MockResponse};

    #[tokio::test]
    async fn local_provider_search_and_season_use_public_anilist_with_local_service_kind() {
        let (endpoint, requests) = spawn_mock_server(|req| {
            let body: serde_json::Value = serde_json::from_str(&req.body).unwrap();
            let is_season = body["variables"].get("season").is_some();
            let title = if is_season {
                "Dungeon Meshi"
            } else {
                "Sousou no Frieren"
            };
            MockResponse::json(
                200,
                serde_json::json!({
                    "data": {
                        "Page": {
                            "media": [{
                                "id": 154587,
                                "idMal": 52991,
                                "episodes": 28,
                                "averageScore": 91,
                                "season": "FALL",
                                "seasonYear": 2023,
                                "description": "Adventure",
                                "genres": ["Adventure"],
                                "title": {
                                    "romaji": title,
                                    "english": title,
                                    "native": "葬送のフリーレン"
                                },
                                "coverImage": { "extraLarge": "https://img/cover.jpg", "large": null },
                                "bannerImage": "https://img/banner.jpg",
                                "studios": { "nodes": [{ "name": "Madhouse" }] }
                            }]
                        }
                    }
                })
                .to_string(),
            )
        })
        .await;

        let provider = LocalOnlyProvider::with_endpoint(endpoint);
        assert!(provider.fetch_user_list().await.unwrap().is_empty());
        provider
            .push_entry(&PendingSyncOp {
                id: 1,
                service: ServiceKind::LocalOnly,
                service_id: "154587".into(),
                episodes_watched: Some(2),
                status: None,
                score: None,
                notes: None,
                is_rewatching: None,
                num_times_rewatched: None,
                queued_at: 100,
            })
            .await
            .unwrap();
        provider.delete_entry("154587").await.unwrap();

        let search_res = provider.search_anime("Frieren").await.unwrap();
        assert_eq!(search_res.len(), 1);
        assert_eq!(search_res[0].service, ServiceKind::LocalOnly);
        assert_eq!(search_res[0].mal_id, Some(52991));

        let season_res = provider
            .fetch_season(&SeasonQuery {
                year: 2024,
                season: "winter".into(),
                page: None,
            })
            .await
            .unwrap();
        assert_eq!(season_res.items.len(), 1);
        assert_eq!(season_res.items[0].title, "Dungeon Meshi");
        assert_eq!(requests.lock().unwrap().len(), 2);
    }
}
