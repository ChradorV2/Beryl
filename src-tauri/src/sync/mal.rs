use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use async_trait::async_trait;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use url::Url;

use crate::db::Database;
use crate::models::{
    AiringStatus, AnimeCharacterItem, AnimeEntry, AnimeStatus, CatalogAnime, CatalogManga,
    CatalogPage, HistoryEvent, MangaEntry, MangaStatus, PendingMangaSyncOp, PendingSyncOp,
    PublishingStatus, RelatedMediaItem, SeasonQuery, ServiceKind,
};
use crate::sync::{
    anilist, build_http_client, derive_season_from_iso_date, ensure_success, non_empty,
    normalize_season_lower, SyncProvider, SyncSummary, TokenStore,
};

pub const MAL_REDIRECT_URI: &str = "http://127.0.0.1:47392/callback";
pub const MAL_AUTH_URL: &str = "https://myanimelist.net/v1/oauth2/authorize";
pub const MAL_TOKEN_URL: &str = "https://myanimelist.net/v1/oauth2/token";
pub const MAL_API_BASE: &str = "https://api.myanimelist.net/v2";
pub const MAL_WEB_BASE: &str = "https://myanimelist.net";
pub const DEFAULT_MAL_CLIENT_ID: Option<&str> = option_env!("DEFAULT_MAL_CLIENT_ID");

const MAL_LOOPBACK_ADDR: &str = "127.0.0.1:47392";
const OAUTH_TIMEOUT_SECS: u64 = 180;
const TOKEN_REFRESH_SKEW_SECS: i64 = 60;
const LIST_FIELDS: &str = "list_status{status,score,num_episodes_watched,is_rewatching,num_times_rewatched,finish_date,comments,updated_at},alternative_titles,num_episodes,media_type,status,start_date,end_date,synopsis,genres,studios,start_season,mean,main_picture,broadcast";
const CATALOG_FIELDS: &str =
    "id,title,main_picture,alternative_titles,synopsis,num_episodes,media_type,status,start_date,end_date,genres,studios,start_season,mean,broadcast";
const MANGA_LIST_FIELDS: &str = "list_status{status,score,num_chapters_read,num_volumes_read,is_rereading,num_times_reread,finish_date,comments,updated_at},alternative_titles,num_chapters,num_volumes,status,start_date,end_date,synopsis,genres,authors{first_name,last_name},media_type,mean,main_picture";
const MANGA_CATALOG_FIELDS: &str = "id,title,main_picture,alternative_titles,synopsis,num_chapters,num_volumes,status,start_date,end_date,genres,authors{first_name,last_name},media_type,mean";

/// PKCE verifier/challenge pair for MyAnimeList OAuth2 (`plain` method per MAL v2 spec).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PkceChallenge {
    pub verifier: String,
    pub challenge: String,
    pub method: &'static str,
}

/// Persisted MyAnimeList OAuth2 credentials and resolved account name.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MalTokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    pub username: Option<String>,
}

/// Resolves the effective MAL Client ID from user settings or compile-time `DEFAULT_MAL_CLIENT_ID`.
pub fn resolve_client_id(configured: Option<&str>) -> Option<String> {
    configured
        .and_then(|s| {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        })
        .or_else(|| {
            DEFAULT_MAL_CLIENT_ID.and_then(|s| {
                let trimmed = s.trim();
                (!trimmed.is_empty()).then(|| trimmed.to_string())
            })
        })
}

/// Generates a 64-character URL-safe PKCE verifier/challenge pair (within RFC 7636 43..=128 bounds).
pub fn generate_pkce() -> PkceChallenge {
    let mut bytes = [0u8; 48];
    rand::thread_rng().fill_bytes(&mut bytes);
    let verifier = URL_SAFE_NO_PAD.encode(bytes);
    PkceChallenge {
        challenge: verifier.clone(),
        verifier,
        method: "plain",
    }
}

/// Builds the MyAnimeList OAuth2 PKCE authorization URL.
pub fn authorize_url(
    client_id: &str,
    pkce: &PkceChallenge,
    state: Option<&str>,
) -> Result<String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        bail!("MyAnimeList Client ID cannot be empty");
    }
    let mut url = Url::parse(MAL_AUTH_URL).context("invalid MAL auth URL constant")?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs
            .append_pair("response_type", "code")
            .append_pair("client_id", cid)
            .append_pair("code_challenge", &pkce.challenge)
            .append_pair("code_challenge_method", pkce.method)
            .append_pair("redirect_uri", MAL_REDIRECT_URI);
        if let Some(st) = state {
            pairs.append_pair("state", st);
        }
    }
    Ok(url.into())
}

/// Maps a MyAnimeList status string into the unified 5-bucket `AnimeStatus`.
pub fn map_status(raw: &str) -> AnimeStatus {
    match raw.trim().to_ascii_lowercase().as_str() {
        "watching" => AnimeStatus::Watching,
        "completed" => AnimeStatus::Completed,
        "on_hold" => AnimeStatus::OnHold,
        "dropped" => AnimeStatus::Dropped,
        "plan_to_watch" => AnimeStatus::PlanToWatch,
        _ => AnimeStatus::PlanToWatch,
    }
}

/// Converts a unified `AnimeStatus` into MyAnimeList's `my_list_status` string.
pub fn to_mal_status(status: AnimeStatus) -> &'static str {
    match status {
        AnimeStatus::Watching => "watching",
        AnimeStatus::Completed => "completed",
        AnimeStatus::OnHold => "on_hold",
        AnimeStatus::Dropped => "dropped",
        AnimeStatus::PlanToWatch => "plan_to_watch",
    }
}

/// Maps a MyAnimeList manga status string into the 5-bucket `MangaStatus`.
pub fn map_manga_status(raw: &str) -> MangaStatus {
    match raw.trim().to_ascii_lowercase().as_str() {
        "reading" => MangaStatus::Reading,
        "completed" => MangaStatus::Completed,
        "on_hold" => MangaStatus::OnHold,
        "dropped" => MangaStatus::Dropped,
        "plan_to_read" => MangaStatus::PlanToRead,
        _ => MangaStatus::PlanToRead,
    }
}

/// Converts a unified `MangaStatus` into MyAnimeList's manga `my_list_status` string.
pub fn to_mal_manga_status(status: MangaStatus) -> &'static str {
    match status {
        MangaStatus::Reading => "reading",
        MangaStatus::Completed => "completed",
        MangaStatus::OnHold => "on_hold",
        MangaStatus::Dropped => "dropped",
        MangaStatus::PlanToRead => "plan_to_read",
    }
}

/// Runs the interactive MyAnimeList OAuth2 PKCE loopback flow on `http://127.0.0.1:47392/callback`.
pub async fn start_pkce_oauth(client_id: &str) -> Result<MalTokens> {
    start_pkce_oauth_with(
        client_id,
        MAL_TOKEN_URL,
        MAL_API_BASE,
        MAL_LOOPBACK_ADDR,
        Duration::from_secs(OAUTH_TIMEOUT_SECS),
        |url, _| open::that(url).context("failed to open system browser for MyAnimeList login"),
    )
    .await
}

/// Testable MAL PKCE loopback OAuth2 flow with configurable endpoints, listener address, timeout, and launcher.
pub async fn start_pkce_oauth_with<F>(
    client_id: &str,
    token_url: &str,
    api_base: &str,
    bind_addr: &str,
    timeout: Duration,
    launch_browser: F,
) -> Result<MalTokens>
where
    F: FnOnce(&str, std::net::SocketAddr) -> Result<()>,
{
    let cid = resolve_client_id(Some(client_id))
        .ok_or_else(|| anyhow!("MyAnimeList Client ID is required"))?;

    let pkce = generate_pkce();
    let mut state_bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut state_bytes);
    let expected_state = URL_SAFE_NO_PAD.encode(state_bytes);
    let auth_url = authorize_url(&cid, &pkce, Some(&expected_state))?;

    let listener = TcpListener::bind(bind_addr)
        .await
        .with_context(|| format!("failed to bind MAL OAuth loopback listener at {bind_addr}"))?;
    let local_addr = listener.local_addr()?;

    launch_browser(&auth_url, local_addr)?;

    let code = tokio::time::timeout(timeout, await_callback_code(&listener, &expected_state))
        .await
        .map_err(|_| anyhow!("MyAnimeList login timed out waiting for browser callback"))??;

    let client = build_http_client();
    let form = [
        ("client_id", cid.as_str()),
        ("code", code.as_str()),
        ("code_verifier", pkce.verifier.as_str()),
        ("grant_type", "authorization_code"),
        ("redirect_uri", MAL_REDIRECT_URI),
    ];

    let token_resp = client
        .post(token_url)
        .form(&form)
        .send()
        .await
        .context("MAL token exchange request failed")?;
    let token_resp = ensure_success(token_resp, "MAL token exchange").await?;
    let payload: MalTokenResponse = token_resp
        .json()
        .await
        .context("failed to parse MAL token response")?;

    let me_url = format!("{}/users/@me", api_base.trim_end_matches('/'));
    let username = fetch_me_username(&client, &me_url, &payload.access_token).await.ok();

    Ok(MalTokens {
        access_token: payload.access_token,
        refresh_token: payload.refresh_token,
        expires_at: Utc::now().timestamp() + payload.expires_in,
        username,
    })
}

async fn await_callback_code(listener: &TcpListener, expected_state: &str) -> Result<String> {
    loop {
        let (mut stream, _) = listener
            .accept()
            .await
            .context("failed accepting loopback OAuth connection")?;
        let mut reader = BufReader::new(&mut stream);
        let mut request_line = String::new();
        if reader.read_line(&mut request_line).await? == 0 {
            continue;
        }
        let target = request_line
            .split_whitespace()
            .nth(1)
            .unwrap_or("/");

        // Drain headers cleanly before writing the response.
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).await? == 0 || line == "\r\n" || line == "\n" {
                break;
            }
        }

        let Ok(parsed) = Url::parse(&format!("http://127.0.0.1{target}")) else {
            write_http_response(
                &mut stream,
                400,
                "Bad Request",
                "<html><body>Bad Request</body></html>",
            )
            .await;
            continue;
        };
        if parsed.path() != "/callback" {
            write_http_response(
                &mut stream,
                404,
                "Not Found",
                "<html><body>Not Found</body></html>",
            )
            .await;
            continue;
        }

        let params: std::collections::HashMap<String, String> = parsed
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();

        if let Some(err) = params.get("error") {
            let desc = params
                .get("error_description")
                .map(String::as_str)
                .unwrap_or(err.as_str());
            write_http_response(
                &mut stream,
                400,
                "Bad Request",
                "<html><body><h2>MyAnimeList authorization failed.</h2><p>You can close this tab and retry from Beryl.</p></body></html>",
            )
            .await;
            bail!("MyAnimeList authorization failed: {desc}");
        }

        if params.get("state").map(String::as_str) != Some(expected_state) {
            write_http_response(
                &mut stream,
                400,
                "Bad Request",
                "<html><body><h2>Invalid OAuth state.</h2></body></html>",
            )
            .await;
            bail!("MyAnimeList OAuth callback state mismatch");
        }

        if let Some(code) = params.get("code").filter(|c| !c.is_empty()) {
            write_http_response(
                &mut stream,
                200,
                "OK",
                "<html><body style=\"font-family:sans-serif;background:#141415;color:#EDEDED;padding:2rem\"><h2>Authorization complete</h2><p>You can close this browser tab and return to Beryl.</p></body></html>",
            )
            .await;
            return Ok(code.clone());
        }

        write_http_response(
            &mut stream,
            400,
            "Bad Request",
            "<html><body><h2>Missing authorization code.</h2></body></html>",
        )
        .await;
        bail!("MyAnimeList OAuth callback missing authorization code");
    }
}

async fn write_http_response(
    stream: &mut tokio::net::TcpStream,
    status: u16,
    reason: &str,
    html: &str,
) {
    let raw = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
        html.len()
    );
    let _ = stream.write_all(raw.as_bytes()).await;
    let _ = stream.shutdown().await;
}

async fn fetch_me_username(
    client: &reqwest::Client,
    me_url: &str,
    access_token: &str,
) -> Result<String> {
    let resp = client
        .get(me_url)
        .bearer_auth(access_token)
        .send()
        .await
        .context("failed to fetch MAL @me profile")?;
    let resp = ensure_success(resp, "MAL @me profile").await?;
    let me: MalMeResponse = resp.json().await.context("failed to parse MAL @me JSON")?;
    Ok(me.name)
}

/// MyAnimeList v2 REST `SyncProvider` implementation.
#[derive(Debug, Clone)]
pub struct MalProvider {
    client: reqwest::Client,
    client_id: Option<String>,
    token_store: TokenStore,
    api_base: String,
    token_url: String,
    fallback_anilist_url: String,
}

impl MalProvider {
    /// Creates a `MalProvider` targeting production MyAnimeList v2 endpoints.
    pub fn new(client_id: Option<String>, token_store: TokenStore) -> Self {
        Self::with_endpoints(client_id, token_store, MAL_API_BASE, MAL_TOKEN_URL)
    }

    /// Creates a `MalProvider` with custom REST endpoints (useful for tests).
    pub fn with_endpoints(
        client_id: Option<String>,
        token_store: TokenStore,
        api_base: impl Into<String>,
        token_url: impl Into<String>,
    ) -> Self {
        Self {
            client: build_http_client(),
            client_id: resolve_client_id(client_id.as_deref()),
            token_store,
            api_base: api_base.into().trim_end_matches('/').to_string(),
            token_url: token_url.into(),
            fallback_anilist_url: anilist::ANILIST_GRAPHQL_URL.to_string(),
        }
    }

    fn load_tokens(&self) -> Option<MalTokens> {
        self.token_store
            .load_json::<MalTokens>(ServiceKind::MyAnimeList)
            .ok()
            .flatten()
    }

    async fn valid_access_token(&self) -> Result<String> {
        let tokens = self
            .token_store
            .load_json::<MalTokens>(ServiceKind::MyAnimeList)?
            .ok_or_else(|| anyhow!("MyAnimeList is not authenticated"))?;

        let now = Utc::now().timestamp();
        if tokens.expires_at > now + TOKEN_REFRESH_SKEW_SECS {
            return Ok(tokens.access_token);
        }

        if let Some(refreshed) = self.try_refresh_tokens(&tokens).await? {
            return Ok(refreshed.access_token);
        }
        Ok(tokens.access_token)
    }

    async fn try_refresh_tokens(&self, current: &MalTokens) -> Result<Option<MalTokens>> {
        let Some(ref cid) = self.client_id else {
            return Ok(None);
        };
        if current.refresh_token.trim().is_empty() {
            return Ok(None);
        }
        let form = [
            ("grant_type", "refresh_token"),
            ("client_id", cid.as_str()),
            ("refresh_token", current.refresh_token.as_str()),
        ];
        let resp = self
            .client
            .post(&self.token_url)
            .form(&form)
            .send()
            .await
            .context("MAL token refresh request failed")?;
        if !resp.status().is_success() {
            return Ok(None);
        }
        let payload: MalTokenResponse = resp
            .json()
            .await
            .context("failed to parse MAL refresh response")?;
        let refreshed = MalTokens {
            access_token: payload.access_token,
            refresh_token: payload.refresh_token,
            expires_at: Utc::now().timestamp() + payload.expires_in,
            username: current.username.clone(),
        };
        self.token_store
            .save_json(ServiceKind::MyAnimeList, &refreshed)?;
        Ok(Some(refreshed))
    }

    async fn send_authed_raw<F>(&self, build: F, context: &str) -> Result<reqwest::Response>
    where
        F: Fn(&reqwest::Client, &str) -> reqwest::RequestBuilder,
    {
        let token = self.valid_access_token().await?;
        let resp = build(&self.client, &token)
            .send()
            .await
            .with_context(|| format!("{context} request failed"))?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            if let Some(current) = self.load_tokens() {
                if let Some(refreshed) = self.try_refresh_tokens(&current).await? {
                    return build(&self.client, &refreshed.access_token)
                        .send()
                        .await
                        .with_context(|| format!("{context} retry request failed"));
                }
            }
        }
        Ok(resp)
    }

    async fn send_authed_with_refresh<F>(&self, build: F, context: &str) -> Result<reqwest::Response>
    where
        F: Fn(&reqwest::Client, &str) -> reqwest::RequestBuilder,
    {
        let resp = self.send_authed_raw(build, context).await?;
        ensure_success(resp, context).await
    }

    async fn catalog_get(&self, url: &str, context: &str) -> Result<MalCatalogPage> {
        let resp = if self.is_authenticated() {
            let authed = self
                .send_authed_raw(|c, tok| c.get(url).bearer_auth(tok), context)
                .await?;
            if authed.status() == reqwest::StatusCode::UNAUTHORIZED {
                if let Some(ref cid) = self.client_id {
                    self.client
                        .get(url)
                        .header("X-MAL-CLIENT-ID", cid)
                        .send()
                        .await
                        .with_context(|| format!("{context} request failed"))?
                } else {
                    authed
                }
            } else {
                authed
            }
        } else if let Some(ref cid) = self.client_id {
            self.client
                .get(url)
                .header("X-MAL-CLIENT-ID", cid)
                .send()
                .await
                .with_context(|| format!("{context} request failed"))?
        } else {
            bail!("MyAnimeList client ID or login is required");
        };

        let resp = ensure_success(resp, context).await?;
        resp.json()
            .await
            .with_context(|| format!("failed to parse {context} JSON"))
    }

    pub async fn fetch_user_manga_list(&self) -> Result<Vec<MangaEntry>> {
        let mut next_url = Some(format!(
            "{}/users/@me/mangalist?fields={}&limit=1000&nsfw=true",
            self.api_base,
            url::form_urlencoded::byte_serialize(MANGA_LIST_FIELDS.as_bytes()).collect::<String>()
        ));
        let mut entries = Vec::new();

        while let Some(url) = next_url {
            let resp = self
                .send_authed_with_refresh(|c, tok| c.get(&url).bearer_auth(tok), "MAL mangalist")
                .await?;
            let page: MalMangaListPage = resp
                .json()
                .await
                .context("failed to parse MAL mangalist JSON")?;
            for item in page.data {
                entries.push(map_manga_list_item_to_entry(item));
            }
            next_url = page.paging.and_then(|p| p.next);
        }

        Ok(entries)
    }

    pub async fn push_manga_entry(&self, op: &PendingMangaSyncOp) -> Result<()> {
        let mut form: Vec<(&'static str, String)> = Vec::new();
        if let Some(status) = op.status {
            form.push(("status", to_mal_manga_status(status).to_string()));
        }
        if let Some(ch) = op.chapters_read {
            form.push(("num_chapters_read", ch.to_string()));
        }
        if let Some(vol) = op.volumes_read {
            form.push(("num_volumes_read", vol.to_string()));
        }
        if let Some(score) = op.score {
            let rounded = score.round().clamp(0.0, 10.0) as u32;
            form.push(("score", rounded.to_string()));
        }
        if let Some(ref notes) = op.notes {
            form.push(("comments", notes.clone()));
        }
        if let Some(is_rereading) = op.is_rereading {
            form.push(("is_rereading", if is_rereading { "true" } else { "false" }.to_string()));
        }
        if let Some(times) = op.num_times_reread {
            form.push(("num_times_reread", times.to_string()));
        }
        if form.is_empty() {
            return Ok(());
        }

        let url = format!("{}/manga/{}/my_list_status", self.api_base, op.service_id);
        self.send_authed_with_refresh(
            |c, tok| c.patch(&url).bearer_auth(tok).form(&form),
            "MAL update manga list status",
        )
        .await?;
        Ok(())
    }

    pub async fn search_manga(
        &self,
        query: &str,
        target_service: ServiceKind,
    ) -> Result<Vec<CatalogManga>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        if target_service != ServiceKind::MyAnimeList
            || (!self.is_authenticated() && self.client_id.is_none())
        {
            return anilist::search_public_manga_catalog(
                &self.client,
                &self.fallback_anilist_url,
                trimmed,
                target_service,
            )
            .await;
        }

        let mut url = Url::parse(&format!("{}/manga", self.api_base))?;
        url.query_pairs_mut()
            .append_pair("q", trimmed)
            .append_pair("limit", "25")
            .append_pair("fields", MANGA_CATALOG_FIELDS);

        let resp = if self.is_authenticated() {
            let authed = self
                .send_authed_raw(|c, tok| c.get(url.as_str()).bearer_auth(tok), "MAL manga search")
                .await?;
            if authed.status() == reqwest::StatusCode::UNAUTHORIZED {
                if let Some(ref cid) = self.client_id {
                    self.client
                        .get(url.as_str())
                        .header("X-MAL-CLIENT-ID", cid)
                        .send()
                        .await
                        .context("MAL manga search request failed")?
                } else {
                    authed
                }
            } else {
                authed
            }
        } else if let Some(ref cid) = self.client_id {
            self.client
                .get(url.as_str())
                .header("X-MAL-CLIENT-ID", cid)
                .send()
                .await
                .context("MAL manga search request failed")?
        } else {
            bail!("MyAnimeList client ID or login is required");
        };

        let resp = ensure_success(resp, "MAL manga search").await?;
        let page: MalMangaCatalogPage = resp
            .json()
            .await
            .context("failed to parse MAL manga search JSON")?;
        Ok(page
            .data
            .into_iter()
            .map(|i| map_manga_node_to_catalog(i.node))
            .collect())
    }

    /// Immediately pushes queued `pending_manga_sync_ops` without performing a full manga pull.
    ///
    /// Coalesces ops targeting the same `service_id` in FIFO order and preserves failed/remaining
    /// ops in SQLite for retry.
    pub async fn push_pending_manga_ops(&self, db: &Database) -> Result<usize> {
        if !self.is_authenticated() {
            return Ok(0);
        }

        let pending = db.list_pending_manga_sync_ops(ServiceKind::MyAnimeList)?;
        if pending.is_empty() {
            return Ok(0);
        }

        let mut drained = 0usize;
        for (merged, op_ids) in coalesce_manga_sync_ops(pending) {
            self.push_manga_entry(&merged).await?;
            for id in op_ids {
                db.remove_manga_sync_op(id)?;
                drained += 1;
            }
        }

        Ok(drained)
    }

    pub async fn delete_manga_entry(&self, service_id: &str) -> Result<()> {
        let url = format!("{}/manga/{service_id}/my_list_status", self.api_base);
        let resp = self
            .send_authed_raw(|c, tok| c.delete(&url).bearer_auth(tok), "MAL delete manga list status")
            .await?;
        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(());
        }
        ensure_success(resp, "MAL delete manga list status").await?;
        Ok(())
    }

    pub async fn sync_manga_with_db(&self, db: &Database) -> Result<SyncSummary> {
        let synced_at = Utc::now().timestamp();
        if !self.is_authenticated() {
            bail!("cannot sync MyAnimeList manga: account is not authenticated");
        }

        let pending = db.list_pending_manga_sync_ops(ServiceKind::MyAnimeList)?;
        let mut pushed_ops = 0usize;
        let mut conflicts_resolved = 0usize;

        if !pending.is_empty() {
            let remote_before = self.fetch_user_manga_list().await?;
            let remote_progress: std::collections::HashMap<&str, (u32, u32)> = remote_before
                .iter()
                .map(|e| (e.service_id.as_str(), (e.chapters_read, e.volumes_read)))
                .collect();

            for (mut reconciled, op_ids) in coalesce_manga_sync_ops(pending) {
                if let Some(&(remote_ch, remote_vol)) =
                    remote_progress.get(reconciled.service_id.as_str())
                {
                    if let Some(local_ch) = reconciled.chapters_read {
                        if remote_ch > local_ch && reconciled.is_rereading != Some(true) {
                            reconciled.chapters_read = Some(remote_ch);
                            conflicts_resolved += 1;
                        }
                    }
                    if let Some(local_vol) = reconciled.volumes_read {
                        if remote_vol > local_vol && reconciled.is_rereading != Some(true) {
                            reconciled.volumes_read = Some(remote_vol);
                            conflicts_resolved += 1;
                        }
                    }
                }
                self.push_manga_entry(&reconciled).await?;
                for id in op_ids {
                    db.remove_manga_sync_op(id)?;
                    pushed_ops += 1;
                }
            }
        }

        let fresh_remote = self.fetch_user_manga_list().await?;
        let pulled_entries = fresh_remote.len();
        for entry in &fresh_remote {
            db.upsert_manga(entry)?;
        }

        let finish_ts = Utc::now().timestamp();
        db.append_history(&HistoryEvent {
            id: 0,
            service: ServiceKind::MyAnimeList,
            anime_id: None,
            anime_title: "MyAnimeList Manga".to_string(),
            kind: "sync".to_string(),
            source: "sync".to_string(),
            details: format!(
                "Synced {pulled_entries} manga ({pushed_ops} pushed, {conflicts_resolved} conflicts resolved)"
            ),
            timestamp: finish_ts,
        })?;

        Ok(SyncSummary {
            service: ServiceKind::MyAnimeList,
            pushed_ops,
            pulled_entries,
            conflicts_resolved,
            skipped: false,
            synced_at: synced_at.max(finish_ts),
            changes: Vec::new(),
        })
    }
}

#[async_trait]
impl SyncProvider for MalProvider {
    fn kind(&self) -> ServiceKind {
        ServiceKind::MyAnimeList
    }

    fn is_authenticated(&self) -> bool {
        self.load_tokens()
            .is_some_and(|t| !t.access_token.trim().is_empty())
    }

    fn authenticated_username(&self) -> Option<String> {
        self.load_tokens().and_then(|t| t.username)
    }

    async fn fetch_user_list(&self) -> Result<Vec<AnimeEntry>> {
        let mut next_url = Some(format!(
            "{}/users/@me/animelist?fields={}&limit=1000&nsfw=true",
            self.api_base,
            url::form_urlencoded::byte_serialize(LIST_FIELDS.as_bytes()).collect::<String>()
        ));
        let mut entries = Vec::new();

        while let Some(url) = next_url {
            let resp = self
                .send_authed_with_refresh(|c, tok| c.get(&url).bearer_auth(tok), "MAL animelist")
                .await?;
            let page: MalListPage = resp
                .json()
                .await
                .context("failed to parse MAL animelist JSON")?;
            for item in page.data {
                entries.push(map_list_item_to_entry(item));
            }
            next_url = page.paging.and_then(|p| p.next);
        }

        Ok(entries)
    }

    async fn push_entry(&self, op: &PendingSyncOp) -> Result<()> {
        let mut form: Vec<(&'static str, String)> = Vec::new();
        if let Some(status) = op.status {
            form.push(("status", to_mal_status(status).to_string()));
        }
        if let Some(ep) = op.episodes_watched {
            form.push(("num_watched_episodes", ep.to_string()));
        }
        if let Some(score) = op.score {
            let rounded = score.round().clamp(0.0, 10.0) as u32;
            form.push(("score", rounded.to_string()));
        }
        if let Some(ref notes) = op.notes {
            form.push(("comments", notes.clone()));
        }
        if let Some(is_rewatching) = op.is_rewatching {
            form.push(("is_rewatching", if is_rewatching { "true" } else { "false" }.to_string()));
        }
        if let Some(times) = op.num_times_rewatched {
            form.push(("num_times_rewatched", times.to_string()));
        }
        if form.is_empty() {
            return Ok(());
        }

        let url = format!("{}/anime/{}/my_list_status", self.api_base, op.service_id);
        self.send_authed_with_refresh(
            |c, tok| c.patch(&url).bearer_auth(tok).form(&form),
            "MAL update list status",
        )
        .await?;
        Ok(())
    }

    async fn delete_entry(&self, service_id: &str) -> Result<()> {
        let url = format!("{}/anime/{service_id}/my_list_status", self.api_base);
        let resp = self
            .send_authed_raw(|c, tok| c.delete(&url).bearer_auth(tok), "MAL delete list status")
            .await?;
        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(());
        }
        ensure_success(resp, "MAL delete list status").await?;
        Ok(())
    }

    async fn search_anime(&self, query: &str) -> Result<Vec<CatalogAnime>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        if !self.is_authenticated() && self.client_id.is_none() {
            return anilist::search_public_catalog(
                &self.client,
                &self.fallback_anilist_url,
                trimmed,
                ServiceKind::MyAnimeList,
            )
            .await;
        }

        let mut url = Url::parse(&format!("{}/anime", self.api_base))?;
        url.query_pairs_mut()
            .append_pair("q", trimmed)
            .append_pair("limit", "25")
            .append_pair("fields", CATALOG_FIELDS);
        let page = self.catalog_get(url.as_str(), "MAL search").await?;
        Ok(page.data.into_iter().map(|i| map_node_to_catalog(i.node)).collect())
    }

    async fn fetch_season(&self, query: &SeasonQuery) -> Result<CatalogPage<CatalogAnime>> {
        if !self.is_authenticated() && self.client_id.is_none() {
            return anilist::fetch_public_season(
                &self.client,
                &self.fallback_anilist_url,
                query,
                ServiceKind::MyAnimeList,
            )
            .await;
        }

        const SEASON_PER_PAGE: u32 = 30;
        let current_page = query.page.unwrap_or(1).max(1);
        let offset = (current_page - 1).saturating_mul(SEASON_PER_PAGE);
        let season = normalize_season_lower(&query.season, "MAL")?;
        let mut url = Url::parse(&format!(
            "{}/anime/season/{}/{season}",
            self.api_base, query.year
        ))?;
        url.query_pairs_mut()
            .append_pair("limit", &SEASON_PER_PAGE.to_string())
            .append_pair("offset", &offset.to_string())
            .append_pair("sort", "anime_num_list_users")
            .append_pair("fields", CATALOG_FIELDS);
        let page = self.catalog_get(url.as_str(), "MAL season").await?;
        let has_next_page = page
            .paging
            .as_ref()
            .and_then(|p| p.next.as_ref())
            .is_some();
        let items = page
            .data
            .into_iter()
            .map(|i| map_node_to_catalog(i.node))
            .collect();
        Ok(CatalogPage {
            items,
            current_page,
            per_page: SEASON_PER_PAGE,
            has_next_page,
            last_page: if has_next_page { None } else { Some(current_page) },
        })
    }
}

fn coalesce_manga_sync_ops(
    ops: Vec<PendingMangaSyncOp>,
) -> Vec<(PendingMangaSyncOp, Vec<i64>)> {
    let mut batches: Vec<(PendingMangaSyncOp, Vec<i64>)> = Vec::new();
    let mut index_by_service_id: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();

    for op in ops {
        if let Some(&idx) = index_by_service_id.get(&op.service_id) {
            let (ref mut merged, ref mut ids) = batches[idx];
            if op.chapters_read.is_some() {
                merged.chapters_read = op.chapters_read;
            }
            if op.volumes_read.is_some() {
                merged.volumes_read = op.volumes_read;
            }
            if op.status.is_some() {
                merged.status = op.status;
            }
            if op.score.is_some() {
                merged.score = op.score;
            }
            if op.notes.is_some() {
                merged.notes = op.notes;
            }
            if op.is_rereading.is_some() {
                merged.is_rereading = op.is_rereading;
            }
            if op.num_times_reread.is_some() {
                merged.num_times_reread = op.num_times_reread;
            }
            merged.queued_at = op.queued_at;
            ids.push(op.id);
        } else {
            let idx = batches.len();
            index_by_service_id.insert(op.service_id.clone(), idx);
            let op_id = op.id;
            batches.push((op, vec![op_id]));
        }
    }

    batches
}

fn map_node_to_catalog(node: MalNode) -> CatalogAnime {
    let alt = node.alternative_titles.unwrap_or_default();
    let cover_url = node
        .main_picture
        .and_then(|p| p.large.or(p.medium));
    let studio = node.studios.into_iter().next().map(|s| s.name);

    CatalogAnime {
        service: ServiceKind::MyAnimeList,
        service_id: node.id.to_string(),
        mal_id: Some(node.id),
        title: node.title,
        title_english: non_empty(alt.en),
        synopsis: non_empty(node.synopsis),
        episodes_total: node.num_episodes.filter(|&n| n > 0),
        score: node.mean,
        genres: node.genres.into_iter().map(|g| g.name).collect(),
        studio,
        season: node.start_season.as_ref().map(|s| s.season.clone()),
        season_year: node.start_season.map(|s| s.year),
        cover_url,
        banner_url: None,
        airing_status: node.status.as_deref().and_then(map_mal_airing_status),
        start_date: non_empty(node.start_date),
        end_date: non_empty(node.end_date),
        next_airing_episode: None,
        next_airing_at: None,
        media_type: non_empty(node.media_type),
    }
}

fn map_list_item_to_entry(item: MalListItem) -> AnimeEntry {
    let node = item.node;
    let alt = node.alternative_titles.unwrap_or_default();
    let cover_url = node
        .main_picture
        .and_then(|p| p.large.or(p.medium));
    let studio = node.studios.into_iter().next().map(|s| s.name);
    let list_status = item.list_status;
    let updated_at = list_status
        .updated_at
        .as_deref()
        .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
        .map(|dt| dt.timestamp())
        .unwrap_or_else(|| Utc::now().timestamp());

    AnimeEntry {
        id: 0,
        service: ServiceKind::MyAnimeList,
        service_id: node.id.to_string(),
        mal_id: Some(node.id),
        title: node.title,
        title_english: non_empty(alt.en),
        title_native: non_empty(alt.ja),
        synonyms: alt.synonyms,
        status: map_status(&list_status.status),
        episodes_watched: list_status.num_episodes_watched,
        episodes_total: node.num_episodes.filter(|&n| n > 0),
        score: list_status.score as f32,
        mean_score: node.mean.filter(|&s| s > 0.0),
        synopsis: non_empty(node.synopsis),
        genres: node.genres.into_iter().map(|g| g.name).collect(),
        studio,
        season: node.start_season.as_ref().map(|s| s.season.clone()),
        season_year: node.start_season.map(|s| s.year),
        cover_url,
        banner_url: None,
        local_episodes: Vec::new(),
        notes: non_empty(list_status.comments),
        updated_at,
        airing_status: node.status.as_deref().and_then(map_mal_airing_status),
        start_date: non_empty(node.start_date),
        end_date: non_empty(node.end_date),
        next_airing_episode: None,
        next_airing_at: None,
        is_rewatching: list_status.is_rewatching,
        num_times_rewatched: list_status.num_times_rewatched,
        user_start_date: None,
        user_finish_date: non_empty(list_status.finish_date),
        media_type: non_empty(node.media_type),
        broadcast_day: node
            .broadcast
            .as_ref()
            .and_then(|b| non_empty(b.day_of_the_week.clone())),
        broadcast_time: node
            .broadcast
            .and_then(|b| non_empty(b.start_time)),
        custom_tags: Vec::new(),
    }
}

fn map_mal_airing_status(raw: &str) -> Option<AiringStatus> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "currently_airing" => Some(AiringStatus::CurrentlyAiring),
        "finished_airing" => Some(AiringStatus::FinishedAiring),
        "not_yet_aired" => Some(AiringStatus::NotYetAired),
        _ => None,
    }
}

fn map_mal_publishing_status(raw: &str) -> Option<PublishingStatus> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "currently_publishing" => Some(PublishingStatus::CurrentlyPublishing),
        "finished" => Some(PublishingStatus::Finished),
        "not_yet_published" => Some(PublishingStatus::NotYetPublished),
        "on_hiatus" => Some(PublishingStatus::OnHiatus),
        "discontinued" => Some(PublishingStatus::Discontinued),
        _ => None,
    }
}

fn format_mal_authors(authors: Vec<MalAuthorEdge>) -> Vec<String> {
    authors
        .into_iter()
        .filter_map(|edge| {
            let parts: Vec<&str> = [
                edge.node.first_name.as_deref().map(str::trim),
                edge.node.last_name.as_deref().map(str::trim),
            ]
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
            .collect();
            (!parts.is_empty()).then(|| parts.join(" "))
        })
        .collect()
}

fn map_manga_node_to_catalog(node: MalMangaNode) -> CatalogManga {
    let alt = node.alternative_titles.unwrap_or_default();
    let cover_url = node.main_picture.and_then(|p| p.large.or(p.medium));
    CatalogManga {
        service: ServiceKind::MyAnimeList,
        service_id: node.id.to_string(),
        mal_id: Some(node.id),
        title: node.title,
        title_english: non_empty(alt.en),
        synopsis: non_empty(node.synopsis),
        chapters_total: node.num_chapters.filter(|&n| n > 0),
        volumes_total: node.num_volumes.filter(|&n| n > 0),
        score: node.mean,
        genres: node.genres.into_iter().map(|g| g.name).collect(),
        authors: format_mal_authors(node.authors),
        media_type: non_empty(node.media_type),
        publishing_status: node.status.as_deref().and_then(map_mal_publishing_status),
        start_date: non_empty(node.start_date),
        end_date: non_empty(node.end_date),
        cover_url,
    }
}

fn map_manga_list_item_to_entry(item: MalMangaListItem) -> MangaEntry {
    let node = item.node;
    let alt = node.alternative_titles.unwrap_or_default();
    let cover_url = node.main_picture.and_then(|p| p.large.or(p.medium));
    let ls = item.list_status;
    let updated_at = ls
        .updated_at
        .as_deref()
        .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
        .map(|dt| dt.timestamp())
        .unwrap_or_else(|| Utc::now().timestamp());

    MangaEntry {
        id: 0,
        service: ServiceKind::MyAnimeList,
        service_id: node.id.to_string(),
        mal_id: Some(node.id),
        title: node.title,
        title_english: non_empty(alt.en),
        title_native: non_empty(alt.ja),
        synonyms: alt.synonyms,
        status: map_manga_status(&ls.status),
        chapters_read: ls.num_chapters_read,
        chapters_total: node.num_chapters.filter(|&n| n > 0),
        volumes_read: ls.num_volumes_read,
        volumes_total: node.num_volumes.filter(|&n| n > 0),
        score: ls.score as f32,
        mean_score: node.mean.filter(|&s| s > 0.0),
        synopsis: non_empty(node.synopsis),
        genres: node.genres.into_iter().map(|g| g.name).collect(),
        authors: format_mal_authors(node.authors),
        media_type: non_empty(node.media_type),
        publishing_status: node.status.as_deref().and_then(map_mal_publishing_status),
        start_date: non_empty(node.start_date),
        end_date: non_empty(node.end_date),
        cover_url,
        notes: non_empty(ls.comments),
        updated_at,
        is_rereading: ls.is_rereading,
        num_times_reread: ls.num_times_reread,
        user_start_date: None,
        user_finish_date: non_empty(ls.finish_date),
        read_url: None,
        custom_tags: Vec::new(),
    }
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
pub async fn fetch_public_manga_list(username: &str) -> Result<Vec<MangaEntry>> {
    fetch_public_manga_list_from(MAL_WEB_BASE, username).await
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
pub async fn fetch_public_manga_list_from(
    web_base: &str,
    username: &str,
) -> Result<Vec<MangaEntry>> {
    let trimmed = username.trim();
    if trimmed.is_empty() {
        bail!("MyAnimeList username cannot be empty");
    }

    let client = build_http_client();
    let base = web_base.trim_end_matches('/');
    let mut raw_items = Vec::new();
    let mut offset = 0usize;
    const PAGE_SIZE: usize = 300;
    const MAX_PAGES: usize = 50;

    for _ in 0..MAX_PAGES {
        let mut url = Url::parse(base).context("invalid MAL public manga profile URL")?;
        url.path_segments_mut()
            .map_err(|_| anyhow!("invalid MAL public manga profile base URL"))?
            .extend(["mangalist", trimmed, "load.json"]);
        url.query_pairs_mut()
            .append_pair("status", "7")
            .append_pair("order", "5")
            .append_pair("offset", &offset.to_string());

        let resp = client
            .get(url)
            .header("Accept", "application/json")
            .send()
            .await
            .context("failed to reach MyAnimeList public manga profile endpoint")?;

        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            bail!("MyAnimeList user '{trimmed}' was not found");
        }
        if status == reqwest::StatusCode::BAD_REQUEST || status == reqwest::StatusCode::FORBIDDEN {
            bail!("MyAnimeList manga list for '{trimmed}' is private or restricted");
        }
        let resp = ensure_success(resp, "MAL public manga profile import").await?;
        let page: Vec<PublicMalMangaItem> = resp
            .json()
            .await
            .context("failed to parse MyAnimeList public manga profile JSON")?;

        let count = page.len();
        raw_items.extend(page);

        if count < PAGE_SIZE {
            break;
        }
        offset += PAGE_SIZE;
    }

    let day_first = detect_day_first_dates(raw_items.iter().flat_map(|item| {
        [
            item.manga_start_date_string.as_deref(),
            item.manga_end_date_string.as_deref(),
        ]
    }));
    let base_now = Utc::now().timestamp();
    let entries = raw_items
        .into_iter()
        .enumerate()
        .filter_map(|(idx, item)| {
            map_public_manga_item_to_entry(item, day_first, base_now - idx as i64)
        })
        .collect();

    Ok(entries)
}

fn map_public_manga_item_to_entry(
    item: PublicMalMangaItem,
    day_first: bool,
    fallback_updated_at: i64,
) -> Option<MangaEntry> {
    let title = json_value_to_string(item.manga_title.as_ref())?;
    let title_english = json_value_to_string(item.manga_english.as_ref());
    let start_date = item
        .manga_start_date_string
        .as_deref()
        .and_then(|raw| parse_mal_public_date_with_order(raw, day_first));
    let end_date = item
        .manga_end_date_string
        .as_deref()
        .and_then(|raw| parse_mal_public_date_with_order(raw, day_first));
    let user_finish_date = item
        .finish_date_string
        .as_deref()
        .and_then(|raw| parse_mal_public_date_with_order(raw, day_first));

    let status = match item.status {
        1 => MangaStatus::Reading,
        2 => MangaStatus::Completed,
        3 => MangaStatus::OnHold,
        4 => MangaStatus::Dropped,
        6 => MangaStatus::PlanToRead,
        _ => MangaStatus::PlanToRead,
    };
    let publishing_status = match item.manga_publishing_status {
        Some(1) => Some(PublishingStatus::CurrentlyPublishing),
        Some(2) => Some(PublishingStatus::Finished),
        Some(3) => Some(PublishingStatus::NotYetPublished),
        Some(4) => Some(PublishingStatus::OnHiatus),
        Some(5) => Some(PublishingStatus::Discontinued),
        _ => None,
    };

    let cover_url = item
        .manga_image_path
        .as_deref()
        .and_then(upgrade_mal_thumbnail_url);
    let updated_at = item
        .updated_at
        .or(item.created_at)
        .unwrap_or(fallback_updated_at);

    Some(MangaEntry {
        id: 0,
        service: ServiceKind::MyAnimeList,
        service_id: item.manga_id.to_string(),
        mal_id: Some(item.manga_id),
        title,
        title_english,
        title_native: None,
        synonyms: Vec::new(),
        status,
        chapters_read: item.num_read_chapters.unwrap_or(0),
        chapters_total: item.manga_num_chapters.filter(|&n| n > 0),
        volumes_read: item.num_read_volumes.unwrap_or(0),
        volumes_total: item.manga_num_volumes.filter(|&n| n > 0),
        score: item.score.unwrap_or(0.0),
        mean_score: item.manga_score_val.filter(|&s| s > 0.0),
        synopsis: None,
        genres: item.genres.into_iter().map(|g| g.name).collect(),
        authors: Vec::new(),
        media_type: non_empty(item.manga_media_type_string),
        publishing_status,
        start_date,
        end_date,
        cover_url,
        notes: json_value_to_string(item.tags.as_ref()),
        updated_at,
        is_rereading: json_value_to_bool(item.is_rereading.as_ref()),
        num_times_reread: 0,
        user_start_date: None,
        user_finish_date,
        read_url: None,
        custom_tags: Vec::new(),
    })
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
// Fetches a public MyAnimeList user's anime list via `load.json` without requiring OAuth credentials.
pub async fn fetch_public_profile_list(username: &str) -> Result<Vec<AnimeEntry>> {
    fetch_public_profile_list_from(MAL_WEB_BASE, username).await
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
pub async fn fetch_public_profile_list_from(
    web_base: &str,
    username: &str,
) -> Result<Vec<AnimeEntry>> {
    let trimmed = username.trim();
    if trimmed.is_empty() {
        bail!("MyAnimeList username cannot be empty");
    }

    let client = build_http_client();
    let base = web_base.trim_end_matches('/');
    let mut raw_items = Vec::new();
    let mut offset = 0usize;
    const PAGE_SIZE: usize = 300;
    const MAX_PAGES: usize = 50;

    for _ in 0..MAX_PAGES {
        let mut url = Url::parse(base).context("invalid MAL public profile URL")?;
        url.path_segments_mut()
            .map_err(|_| anyhow!("invalid MAL public profile base URL"))?
            .extend(["animelist", trimmed, "load.json"]);
        url.query_pairs_mut()
            .append_pair("status", "7")
            .append_pair("order", "5")
            .append_pair("offset", &offset.to_string());

        let resp = client
            .get(url)
            .header("Accept", "application/json")
            .send()
            .await
            .context("failed to reach MyAnimeList public profile endpoint")?;

        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            bail!("MyAnimeList user '{trimmed}' was not found");
        }
        if status == reqwest::StatusCode::BAD_REQUEST || status == reqwest::StatusCode::FORBIDDEN {
            bail!("MyAnimeList list for '{trimmed}' is private or restricted");
        }
        let resp = ensure_success(resp, "MAL public profile import").await?;
        let page: Vec<PublicMalListItem> = resp
            .json()
            .await
            .context("failed to parse MyAnimeList public profile JSON")?;

        let count = page.len();
        raw_items.extend(page);

        if count < PAGE_SIZE {
            break;
        }
        offset += PAGE_SIZE;
    }

    let day_first = detect_day_first_dates(raw_items.iter().flat_map(|item| {
        [
            item.anime_start_date_string.as_deref(),
            item.anime_end_date_string.as_deref(),
        ]
    }));
    let base_now = Utc::now().timestamp();
    let entries = raw_items
        .into_iter()
        .enumerate()
        .filter_map(|(idx, item)| map_public_item_to_entry(item, day_first, base_now - idx as i64))
        .collect();

    Ok(entries)
}

fn map_public_item_to_entry(
    item: PublicMalListItem,
    day_first: bool,
    fallback_updated_at: i64,
) -> Option<AnimeEntry> {
    let title = json_value_to_string(item.anime_title.as_ref())?;
    let title_english = json_value_to_string(item.anime_title_eng.as_ref());
    let start_date = item
        .anime_start_date_string
        .as_deref()
        .and_then(|raw| parse_mal_public_date_with_order(raw, day_first));
    let end_date = item
        .anime_end_date_string
        .as_deref()
        .and_then(|raw| parse_mal_public_date_with_order(raw, day_first));
    let user_finish_date = item
        .finish_date_string
        .as_deref()
        .and_then(|raw| parse_mal_public_date_with_order(raw, day_first));
    let (season_year, season) = derive_season_from_iso_date(start_date.as_deref());

    let status = match item.status {
        1 => AnimeStatus::Watching,
        2 => AnimeStatus::Completed,
        3 => AnimeStatus::OnHold,
        4 => AnimeStatus::Dropped,
        6 => AnimeStatus::PlanToWatch,
        _ => AnimeStatus::PlanToWatch,
    };
    let airing_status = match item.anime_airing_status {
        Some(1) => Some(AiringStatus::CurrentlyAiring),
        Some(2) => Some(AiringStatus::FinishedAiring),
        Some(3) => Some(AiringStatus::NotYetAired),
        _ => None,
    };

    let cover_url = item
        .anime_image_path
        .as_deref()
        .and_then(upgrade_mal_thumbnail_url);
    let studio = item.studios.into_iter().next().map(|s| s.name);
    let updated_at = item
        .updated_at
        .or(item.created_at)
        .unwrap_or(fallback_updated_at);

    Some(AnimeEntry {
        id: 0,
        service: ServiceKind::MyAnimeList,
        service_id: item.anime_id.to_string(),
        mal_id: Some(item.anime_id),
        title,
        title_english,
        title_native: None,
        synonyms: Vec::new(),
        status,
        episodes_watched: item.num_watched_episodes.unwrap_or(0),
        episodes_total: item.anime_num_episodes.filter(|&n| n > 0),
        score: item.score.unwrap_or(0.0),
        mean_score: item.anime_score_val.filter(|&s| s > 0.0),
        synopsis: None,
        genres: item.genres.into_iter().map(|g| g.name).collect(),
        studio,
        season,
        season_year,
        cover_url,
        banner_url: None,
        local_episodes: Vec::new(),
        notes: json_value_to_string(item.tags.as_ref()),
        updated_at,
        airing_status,
        start_date,
        end_date,
        next_airing_episode: None,
        next_airing_at: None,
        is_rewatching: json_value_to_bool(item.is_rewatching.as_ref()),
        num_times_rewatched: 0,
        user_start_date: None,
        user_finish_date,
        media_type: non_empty(item.anime_media_type_string),
        broadcast_day: None,
        broadcast_time: None,
        custom_tags: Vec::new(),
    })
}

fn json_value_to_bool(val: Option<&serde_json::Value>) -> bool {
    match val {
        Some(serde_json::Value::Bool(b)) => *b,
        Some(serde_json::Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        Some(serde_json::Value::String(s)) => matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true"),
        _ => false,
    }
}

fn json_value_to_string(val: Option<&serde_json::Value>) -> Option<String> {
    match val? {
        serde_json::Value::String(s) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Upgrades MAL `load.json` resized thumbnail URLs (`/r/192x272/images/...?...`) to full CDN URLs.
fn upgrade_mal_thumbnail_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(r_idx) = trimmed.find("/r/") {
        let rest = &trimmed[r_idx + 3..];
        if let Some(images_rel) = rest.find("/images/") {
            let prefix = &trimmed[..r_idx];
            let path_and_query = &rest[images_rel..];
            let clean_path = path_and_query
                .split('?')
                .next()
                .unwrap_or(path_and_query);
            return Some(format!("{prefix}{clean_path}"));
        }
    }
    Some(trimmed.to_string())
}

/// Detects whether a MAL `load.json` page uses `DD-MM-YY` (day-first) instead of `MM-DD-YY`
/// by inspecting unambiguous dates where one component exceeds 12.
fn detect_day_first_dates<'a>(dates: impl IntoIterator<Item = Option<&'a str>>) -> bool {
    let mut day_first_votes = 0usize;
    let mut month_first_votes = 0usize;
    for raw in dates.into_iter().flatten() {
        let parts: Vec<&str> = raw.trim().split('-').collect();
        if parts.len() != 3 || parts[0].len() == 4 {
            continue;
        }
        let (Ok(p0), Ok(p1)) = (parts[0].parse::<u32>(), parts[1].parse::<u32>()) else {
            continue;
        };
        if p0 > 12 && p0 <= 31 && (1..=12).contains(&p1) {
            day_first_votes += 1;
        } else if p1 > 12 && p1 <= 31 && (1..=12).contains(&p0) {
            month_first_votes += 1;
        }
    }
    day_first_votes > month_first_votes
}

/// Converts MAL `load.json` date strings (`MM-DD-YY`, `DD-MM-YY`, `MM-DD-YYYY`, `DD-MM-YYYY`, or `YYYY-MM-DD`) to ISO `YYYY-MM-DD`.
fn parse_mal_public_date_with_order(raw: &str, day_first: bool) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<&str> = trimmed.split('-').collect();
    if parts.len() != 3 {
        return None;
    }
    if parts[0].len() == 4 {
        let year: i32 = parts[0].parse().ok()?;
        let month: u32 = parts[1].parse().ok()?;
        let day: u32 = parts[2].parse().ok()?;
        if (1..=12).contains(&month) && (1..=31).contains(&day) {
            return Some(format!("{year:04}-{month:02}-{day:02}"));
        }
        return None;
    }
    let p0: u32 = parts[0].parse().ok()?;
    let p1: u32 = parts[1].parse().ok()?;
    let raw_year: i32 = parts[2].parse().ok()?;
    let (month, day) = if p0 > 12 && p1 <= 12 {
        (p1, p0)
    } else if p1 > 12 && p0 <= 12 {
        (p0, p1)
    } else if day_first {
        (p1, p0)
    } else {
        (p0, p1)
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let year = if parts[2].len() == 2 {
        if raw_year <= 35 {
            2000 + raw_year
        } else {
            1900 + raw_year
        }
    } else if parts[2].len() == 4 {
        raw_year
    } else {
        return None;
    };
    Some(format!("{year:04}-{month:02}-{day:02}"))
}

/// Fetches the official MyAnimeList synopsis for an anime or manga via Jikan v4 public API.
pub async fn fetch_jikan_synopsis(media_type: &str, mal_id: i64) -> Result<Option<String>> {
    let endpoint = match media_type.trim().to_ascii_lowercase().as_str() {
        "anime" => "anime",
        "manga" => "manga",
        other => bail!("unsupported Jikan media type '{other}'"),
    };
    let client = build_http_client();
    let url = format!("https://api.jikan.moe/v4/{endpoint}/{mal_id}");
    let resp = client
        .get(&url)
        .header("Accept", "application/json")
        .send()
        .await
        .context("failed to reach Jikan metadata endpoint")?;
    let resp = ensure_success(resp, "Jikan synopsis fetch").await?;
    let body: serde_json::Value = resp
        .json()
        .await
        .context("failed to parse Jikan response JSON")?;
    let synopsis = body
        .get("data")
        .and_then(|d| d.get("synopsis"))
        .and_then(|s| s.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    Ok(synopsis)
}

/// Fetches related titles (sequels, prequels, side stories, adaptations, etc.) from MyAnimeList via Jikan v4.
pub async fn fetch_jikan_relations(
    media_type: &str,
    mal_id: i64,
) -> Result<Vec<RelatedMediaItem>> {
    let kind = match media_type.trim().to_ascii_lowercase().as_str() {
        "anime" => "anime",
        "manga" => "manga",
        other => bail!("unsupported Jikan relations media_type: {other}"),
    };
    let client = build_http_client();
    let url = format!("https://api.jikan.moe/v4/{kind}/{mal_id}/relations");
    let resp = client
        .get(&url)
        .header("Accept", "application/json")
        .send()
        .await
        .context("failed to reach Jikan relations endpoint")?;
    let resp = ensure_success(resp, "Jikan relations fetch").await?;
    let body: serde_json::Value = resp
        .json()
        .await
        .context("failed to parse Jikan relations JSON")?;
    Ok(parse_jikan_relations_json(&body))
}

pub fn parse_jikan_relations_json(body: &serde_json::Value) -> Vec<RelatedMediaItem> {
    let mut items = Vec::new();
    let Some(groups) = body.get("data").and_then(|d| d.as_array()) else {
        return items;
    };
    for group in groups {
        let Some(relation) = group
            .get("relation")
            .and_then(|r| r.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let Some(entries) = group.get("entry").and_then(|e| e.as_array()) else {
            continue;
        };
        for entry in entries {
            let Some(mal_id) = entry.get("mal_id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let media_type = entry
                .get("type")
                .and_then(|v| v.as_str())
                .unwrap_or("anime")
                .trim()
                .to_ascii_lowercase();
            let Some(title) = entry
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let url = entry
                .get("url")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("https://myanimelist.net/{media_type}/{mal_id}"));
            items.push(RelatedMediaItem {
                mal_id,
                media_type,
                title: title.to_string(),
                url,
                relation: relation.to_string(),
                format: None,
                cover_url: None,
            });
        }
    }
    items
}

/// Fetches main and top supporting characters with their Japanese voice actors (Seiyuu) via Jikan v4.
pub async fn fetch_jikan_anime_characters(mal_id: i64) -> Result<Vec<AnimeCharacterItem>> {
    let client = reqwest::Client::builder()
        .user_agent("Beryl/1.0")
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| build_http_client());
    let url = format!("https://api.jikan.moe/v4/anime/{mal_id}/characters");
    let resp = client
        .get(&url)
        .header("Accept", "application/json")
        .send()
        .await
        .context("failed to reach Jikan characters endpoint")?;
    let resp = ensure_success(resp, "Jikan characters fetch").await?;
    let body: serde_json::Value = resp
        .json()
        .await
        .context("failed to parse Jikan characters JSON")?;
    Ok(parse_jikan_characters_json(&body))
}

pub fn parse_jikan_characters_json(body: &serde_json::Value) -> Vec<AnimeCharacterItem> {
    let Some(rows) = body.get("data").and_then(|d| d.as_array()) else {
        return Vec::new();
    };

    let mut main_chars = Vec::new();
    let mut supporting_chars = Vec::new();

    for row in rows {
        let Some(ch) = row.get("character") else {
            continue;
        };
        let Some(character_mal_id) = ch.get("mal_id").and_then(|v| v.as_i64()) else {
            continue;
        };
        let Some(name) = ch
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let role = row
            .get("role")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Supporting")
            .to_string();
        let image_url = ch
            .pointer("/images/webp/image_url")
            .and_then(|v| v.as_str())
            .or_else(|| ch.pointer("/images/jpg/image_url").and_then(|v| v.as_str()))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let jp_va = row
            .get("voice_actors")
            .and_then(|v| v.as_array())
            .and_then(|vas| {
                vas.iter().find(|va| {
                    va.get("language")
                        .and_then(|l| l.as_str())
                        .is_some_and(|l| l.eq_ignore_ascii_case("Japanese"))
                })
            });

        let voice_actor_name = jp_va
            .and_then(|va| va.pointer("/person/name"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let voice_actor_image_url = jp_va
            .and_then(|va| va.pointer("/person/images/jpg/image_url"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let voice_actor_mal_id = jp_va
            .and_then(|va| va.pointer("/person/mal_id"))
            .and_then(|v| v.as_i64());

        let item = AnimeCharacterItem {
            character_mal_id,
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

#[derive(Debug, Deserialize)]
struct MalTokenResponse {
    access_token: String,
    refresh_token: String,
    expires_in: i64,
}

#[derive(Debug, Deserialize)]
struct MalMeResponse {
    name: String,
}

#[derive(Debug, Deserialize)]
struct MalListPage {
    #[serde(default)]
    data: Vec<MalListItem>,
    paging: Option<MalPaging>,
}

#[derive(Debug, Deserialize)]
struct MalCatalogPage {
    #[serde(default)]
    data: Vec<MalCatalogItem>,
    #[serde(default)]
    paging: Option<MalPaging>,
}

#[derive(Debug, Deserialize)]
struct MalCatalogItem {
    node: MalNode,
}

#[derive(Debug, Deserialize)]
struct MalPaging {
    next: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MalListItem {
    node: MalNode,
    list_status: MalListStatus,
}

#[derive(Debug, Deserialize)]
struct MalBroadcast {
    day_of_the_week: Option<String>,
    start_time: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MalNode {
    id: i64,
    title: String,
    main_picture: Option<MalPicture>,
    alternative_titles: Option<MalAltTitles>,
    synopsis: Option<String>,
    num_episodes: Option<u32>,
    media_type: Option<String>,
    status: Option<String>,
    start_date: Option<String>,
    end_date: Option<String>,
    #[serde(default)]
    genres: Vec<MalNamedRef>,
    #[serde(default)]
    studios: Vec<MalNamedRef>,
    start_season: Option<MalSeason>,
    mean: Option<f32>,
    broadcast: Option<MalBroadcast>,
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
#[derive(Debug, Deserialize)]
struct PublicMalListItem {
    status: i64,
    score: Option<f32>,
    is_rewatching: Option<serde_json::Value>,
    num_watched_episodes: Option<u32>,
    anime_id: i64,
    anime_title: Option<serde_json::Value>,
    anime_title_eng: Option<serde_json::Value>,
    anime_num_episodes: Option<u32>,
    anime_media_type_string: Option<String>,
    #[serde(default)]
    anime_score_val: Option<f32>,
    anime_airing_status: Option<i64>,
    anime_image_path: Option<String>,
    anime_start_date_string: Option<String>,
    anime_end_date_string: Option<String>,
    finish_date_string: Option<String>,
    #[serde(default)]
    genres: Vec<MalNamedRef>,
    #[serde(default)]
    studios: Vec<MalNamedRef>,
    tags: Option<serde_json::Value>,
    created_at: Option<i64>,
    updated_at: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct MalPicture {
    medium: Option<String>,
    large: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct MalAltTitles {
    #[serde(default)]
    synonyms: Vec<String>,
    en: Option<String>,
    ja: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MalNamedRef {
    name: String,
}

#[derive(Debug, Deserialize)]
struct MalSeason {
    year: i32,
    season: String,
}

#[derive(Debug, Deserialize)]
struct MalListStatus {
    status: String,
    #[serde(default)]
    score: u32,
    #[serde(default)]
    num_episodes_watched: u32,
    #[serde(default)]
    is_rewatching: bool,
    #[serde(default)]
    num_times_rewatched: u32,
    finish_date: Option<String>,
    comments: Option<String>,
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MalMangaListPage {
    #[serde(default)]
    data: Vec<MalMangaListItem>,
    paging: Option<MalPaging>,
}

#[derive(Debug, Deserialize)]
struct MalMangaCatalogPage {
    #[serde(default)]
    data: Vec<MalMangaCatalogItem>,
}

#[derive(Debug, Deserialize)]
struct MalMangaCatalogItem {
    node: MalMangaNode,
}

#[derive(Debug, Deserialize)]
struct MalMangaListItem {
    node: MalMangaNode,
    list_status: MalMangaListStatus,
}

#[derive(Debug, Deserialize)]
struct MalMangaNode {
    id: i64,
    title: String,
    main_picture: Option<MalPicture>,
    alternative_titles: Option<MalAltTitles>,
    synopsis: Option<String>,
    num_chapters: Option<u32>,
    num_volumes: Option<u32>,
    status: Option<String>,
    start_date: Option<String>,
    end_date: Option<String>,
    media_type: Option<String>,
    #[serde(default)]
    genres: Vec<MalNamedRef>,
    #[serde(default)]
    authors: Vec<MalAuthorEdge>,
    mean: Option<f32>,
}

#[derive(Debug, Deserialize)]
struct MalAuthorEdge {
    node: MalAuthorNode,
}

#[derive(Debug, Deserialize)]
struct MalAuthorNode {
    first_name: Option<String>,
    last_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MalMangaListStatus {
    status: String,
    #[serde(default)]
    score: u32,
    #[serde(default)]
    num_chapters_read: u32,
    #[serde(default)]
    num_volumes_read: u32,
    #[serde(default)]
    is_rereading: bool,
    #[serde(default)]
    num_times_reread: u32,
    finish_date: Option<String>,
    comments: Option<String>,
    updated_at: Option<String>,
}

// TEMPORARY TESTING HELPER — remove once official MAL OAuth Client ID is live.
#[derive(Debug, Deserialize)]
struct PublicMalMangaItem {
    status: i64,
    score: Option<f32>,
    is_rereading: Option<serde_json::Value>,
    num_read_chapters: Option<u32>,
    num_read_volumes: Option<u32>,
    manga_id: i64,
    manga_title: Option<serde_json::Value>,
    manga_english: Option<serde_json::Value>,
    manga_num_chapters: Option<u32>,
    manga_num_volumes: Option<u32>,
    #[serde(default)]
    manga_score_val: Option<f32>,
    manga_publishing_status: Option<i64>,
    manga_image_path: Option<String>,
    manga_start_date_string: Option<String>,
    manga_end_date_string: Option<String>,
    finish_date_string: Option<String>,
    manga_media_type_string: Option<String>,
    #[serde(default)]
    genres: Vec<MalNamedRef>,
    tags: Option<serde_json::Value>,
    created_at: Option<i64>,
    updated_at: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::test_http::{spawn_mock_server, MockResponse};

    #[test]
    fn mal_pkce_verifier_and_redirect_uri_match_spec() {
        let pkce = generate_pkce();
        assert!(pkce.verifier.len() >= 43 && pkce.verifier.len() <= 128);
        assert_eq!(pkce.challenge, pkce.verifier);
        assert_eq!(pkce.method, "plain");
        assert!(pkce
            .verifier
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-._~".contains(c)));
        assert_eq!(MAL_REDIRECT_URI, "http://127.0.0.1:47392/callback");

        let url = authorize_url("my-client-id", &pkce, Some("state123")).unwrap();
        assert!(url.contains("code_challenge_method=plain"));
        assert!(url.contains("response_type=code"));
        assert!(url.contains("client_id=my-client-id"));
    }

    #[test]
    fn mal_status_mapping_round_trips_all_five_buckets() {
        assert_eq!(map_status("watching"), AnimeStatus::Watching);
        assert_eq!(map_status("completed"), AnimeStatus::Completed);
        assert_eq!(map_status("on_hold"), AnimeStatus::OnHold);
        assert_eq!(map_status("dropped"), AnimeStatus::Dropped);
        assert_eq!(map_status("plan_to_watch"), AnimeStatus::PlanToWatch);
        assert_eq!(to_mal_status(AnimeStatus::PlanToWatch), "plan_to_watch");
    }

    #[tokio::test]
    async fn mal_provider_fetches_paginated_list_pushes_deletes_and_searches() {
        let (base_url, requests) = spawn_mock_server(|req| {
            if req.target.starts_with("/users/@me/animelist") && !req.target.contains("offset=1") {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": [{
                            "node": {
                                "id": 52991,
                                "title": "Sousou no Frieren",
                                "main_picture": { "large": "https://cdn.myanimelist.net/frieren.jpg" },
                                "alternative_titles": {
                                    "synonyms": ["Frieren at the Funeral"],
                                    "en": "Frieren: Beyond Journey's End",
                                    "ja": "葬送のフリーレン"
                                },
                                "synopsis": "An elf mage travels north.",
                                "num_episodes": 28,
                                "genres": [{ "id": 2, "name": "Adventure" }],
                                "studios": [{ "id": 11, "name": "Madhouse" }],
                                "start_season": { "year": 2023, "season": "fall" },
                                "mean": 9.31
                            },
                            "list_status": {
                                "status": "watching",
                                "score": 9,
                                "num_episodes_watched": 7,
                                "comments": "Peak",
                                "updated_at": "2024-01-15T12:00:00+00:00"
                            }
                        }],
                        "paging": {
                            "next": format!("http://{}/users/@me/animelist?offset=1", req.headers.get("host").unwrap())
                        }
                    })
                    .to_string(),
                )
            } else if req.target.starts_with("/users/@me/animelist") && req.target.contains("offset=1") {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": [{
                            "node": {
                                "id": 5114,
                                "title": "Fullmetal Alchemist: Brotherhood",
                                "num_episodes": 0
                            },
                            "list_status": {
                                "status": "completed",
                                "score": 10,
                                "num_episodes_watched": 64
                            }
                        }],
                        "paging": {}
                    })
                    .to_string(),
                )
            } else if req.target == "/anime/52991/my_list_status" && req.method == "PATCH" {
                MockResponse::json(200, r#"{"status":"watching","score":9,"num_episodes_watched":8}"#)
            } else if req.target == "/anime/52991/my_list_status" && req.method == "DELETE" {
                MockResponse::json(200, "")
            } else if req.target.starts_with("/anime?") || req.target.starts_with("/anime/season/") {
                MockResponse::json(
                    200,
                    serde_json::json!({
                        "data": [{
                            "node": {
                                "id": 52991,
                                "title": "Sousou no Frieren",
                                "num_episodes": 28,
                                "mean": 9.31
                            }
                        }]
                    })
                    .to_string(),
                )
            } else {
                MockResponse::json(404, "{}")
            }
        })
        .await;

        let store = TokenStore::in_memory();
        store
            .save_json(
                ServiceKind::MyAnimeList,
                &MalTokens {
                    access_token: "mal-tok".into(),
                    refresh_token: "mal-ref".into(),
                    expires_at: Utc::now().timestamp() + 3600,
                    username: Some("Chrador".into()),
                },
            )
            .unwrap();

        let provider = MalProvider::with_endpoints(
            Some("cid".into()),
            store,
            base_url.clone(),
            format!("{base_url}/token"),
        );
        assert!(provider.is_authenticated());
        assert_eq!(provider.authenticated_username().as_deref(), Some("Chrador"));

        let list = provider.fetch_user_list().await.unwrap();
        {
            let reqs = requests.lock().unwrap();
            let anime_get = reqs
                .iter()
                .find(|r| r.method == "GET" && r.target.starts_with("/users/@me/animelist"))
                .unwrap();
            assert!(
                anime_get.target.contains("nsfw=true"),
                "MAL animelist sync must include nsfw=true so gray/NSFW anime sync mean_score"
            );
        }
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].service_id, "52991");
        assert_eq!(list[0].episodes_watched, 7);
        assert_eq!(list[0].episodes_total, Some(28));
        assert_eq!(list[0].score, 9.0);
        assert_eq!(list[0].mean_score, Some(9.31));
        assert_eq!(list[1].episodes_total, None);
        assert_eq!(list[1].mean_score, None);

        provider
            .push_entry(&PendingSyncOp {
                id: 1,
                service: ServiceKind::MyAnimeList,
                service_id: "52991".into(),
                episodes_watched: Some(8),
                status: Some(AnimeStatus::Watching),
                score: Some(9.0),
                notes: Some("Peak".into()),
                is_rewatching: Some(true),
                num_times_rewatched: Some(2),
                queued_at: 100,
            })
            .await
            .unwrap();

        provider.delete_entry("52991").await.unwrap();
        let search = provider.search_anime("Frieren").await.unwrap();
        assert_eq!(search.len(), 1);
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
        assert!(captured.iter().any(|r| r.method == "PATCH"
            && r.body.contains("num_watched_episodes=8")
            && r.body.contains("is_rewatching=true")
            && r.body.contains("num_times_rewatched=2")));
        assert!(captured.iter().any(|r| r.method == "DELETE"));
    }

    #[tokio::test]
    async fn mal_pkce_loopback_exchanges_code_and_fetches_username() {
        let (base_url, requests) = spawn_mock_server(|req| {
            if req.method == "POST" && req.target == "/token" {
                MockResponse::json(
                    200,
                    r#"{"access_token":"new-acc","refresh_token":"new-ref","expires_in":3600}"#,
                )
            } else if req.method == "GET" && req.target == "/users/@me" {
                MockResponse::json(200, r#"{"id":1,"name":"Chrador"}"#)
            } else {
                MockResponse::json(404, "{}")
            }
        })
        .await;

        let tokens = start_pkce_oauth_with(
            "test-cid",
            &format!("{base_url}/token"),
            &base_url,
            "127.0.0.1:0",
            Duration::from_secs(5),
            move |auth_url, local_addr| {
                let parsed = Url::parse(auth_url)?;
                let state = parsed
                    .query_pairs()
                    .find(|(k, _)| k == "state")
                    .map(|(_, v)| v.into_owned())
                    .unwrap();
                let cb_url =
                    format!("http://{local_addr}/callback?code=auth-code-42&state={state}");
                tokio::spawn(async move {
                    let _ = reqwest::get(&cb_url).await;
                });
                Ok(())
            },
        )
        .await
        .unwrap();

        assert_eq!(tokens.access_token, "new-acc");
        assert_eq!(tokens.refresh_token, "new-ref");
        assert_eq!(tokens.username.as_deref(), Some("Chrador"));

        let captured = requests.lock().unwrap();
        assert!(captured
            .iter()
            .any(|r| r.target == "/token" && r.body.contains("code=auth-code-42")));
    }

    #[tokio::test]
    async fn mal_refreshes_expired_token_and_uses_client_id_for_public_search() {
        let (base_url, requests) = spawn_mock_server(|req| {
            if req.method == "POST" && req.target == "/token" {
                MockResponse::json(
                    200,
                    r#"{"access_token":"refreshed-tok","refresh_token":"new-ref","expires_in":3600}"#,
                )
            } else if req.target.starts_with("/users/@me/animelist") {
                if req.headers.get("authorization").map(String::as_str) != Some("Bearer refreshed-tok") {
                    MockResponse::json(401, "{}")
                } else {
                    MockResponse::json(200, r#"{"data":[],"paging":{}}"#)
                }
            } else if req.target.starts_with("/anime?") {
                MockResponse::json(200, r#"{"data":[]}"#)
            } else {
                MockResponse::json(404, "{}")
            }
        })
        .await;

        let store = TokenStore::in_memory();
        store
            .save_json(
                ServiceKind::MyAnimeList,
                &MalTokens {
                    access_token: "stale-tok".into(),
                    refresh_token: "ref-tok".into(),
                    expires_at: 100, // expired
                    username: Some("Chrador".into()),
                },
            )
            .unwrap();

        let authed = MalProvider::with_endpoints(
            Some("cid-123".into()),
            store.clone(),
            base_url.clone(),
            format!("{base_url}/token"),
        );
        assert!(authed.fetch_user_list().await.unwrap().is_empty());
        let saved: MalTokens = store.load_json(ServiceKind::MyAnimeList).unwrap().unwrap();
        assert_eq!(saved.access_token, "refreshed-tok");

        let unauthed_store = TokenStore::in_memory();
        let client_only = MalProvider::with_endpoints(
            Some("cid-123".into()),
            unauthed_store,
            base_url.clone(),
            format!("{base_url}/token"),
        );
        assert!(!client_only.is_authenticated());
        assert!(client_only.search_anime("Frieren").await.unwrap().is_empty());
        let captured = requests.lock().unwrap();
        assert!(captured
            .iter()
            .any(|r| r.headers.get("x-mal-client-id").map(String::as_str) == Some("cid-123")));
    }

    #[tokio::test]
    async fn mal_catalog_refreshes_on_401_and_falls_back_to_client_id() {
        let (base_url, requests) = spawn_mock_server(|req| {
            if req.method == "POST" && req.target == "/token" {
                if req.body.contains("refresh_token=good-ref") {
                    MockResponse::json(
                        200,
                        r#"{"access_token":"fresh-tok","refresh_token":"fresh-ref","expires_in":3600}"#,
                    )
                } else {
                    MockResponse::json(400, r#"{"error":"invalid_grant"}"#)
                }
            } else if req.target.starts_with("/anime?") || req.target.starts_with("/anime/season/") {
                let auth = req.headers.get("authorization").map(String::as_str);
                let cid = req.headers.get("x-mal-client-id").map(String::as_str);
                if auth == Some("Bearer fresh-tok") || cid == Some("cid-fallback") {
                    MockResponse::json(
                        200,
                        serde_json::json!({
                            "data": [{
                                "node": {
                                    "id": 52991,
                                    "title": "Sousou no Frieren",
                                    "num_episodes": 28
                                }
                            }]
                        })
                        .to_string(),
                    )
                } else {
                    MockResponse::json(401, r#"{"error":"invalid_token"}"#)
                }
            } else {
                MockResponse::json(404, "{}")
            }
        })
        .await;

        // 1) Authenticated user whose token is past expiry/401 refreshes via refresh_token for search_anime
        let store_refresh = TokenStore::in_memory();
        store_refresh
            .save_json(
                ServiceKind::MyAnimeList,
                &MalTokens {
                    access_token: "stale-tok".into(),
                    refresh_token: "good-ref".into(),
                    expires_at: Utc::now().timestamp() + 3600, // forces 401-triggered refresh path too
                    username: Some("Chrador".into()),
                },
            )
            .unwrap();
        let provider_refresh = MalProvider::with_endpoints(
            Some("cid-refresh".into()),
            store_refresh.clone(),
            base_url.clone(),
            format!("{base_url}/token"),
        );
        let search_res = provider_refresh.search_anime("Frieren").await.unwrap();
        assert_eq!(search_res.len(), 1);
        assert_eq!(search_res[0].service_id, "52991");
        let persisted: MalTokens = store_refresh.load_json(ServiceKind::MyAnimeList).unwrap().unwrap();
        assert_eq!(persisted.access_token, "fresh-tok");

        // 2) Authenticated user whose refresh token fails falls back to X-MAL-CLIENT-ID on fetch_season
        let store_fallback = TokenStore::in_memory();
        store_fallback
            .save_json(
                ServiceKind::MyAnimeList,
                &MalTokens {
                    access_token: "revoked-tok".into(),
                    refresh_token: "bad-ref".into(),
                    expires_at: 100, // expired
                    username: Some("Chrador".into()),
                },
            )
            .unwrap();
        let provider_fallback = MalProvider::with_endpoints(
            Some("cid-fallback".into()),
            store_fallback,
            base_url.clone(),
            format!("{base_url}/token"),
        );
        let season_res = provider_fallback
            .fetch_season(&SeasonQuery {
                year: 2023,
                season: "fall".into(),
                page: None,
            })
            .await
            .unwrap();
        assert_eq!(season_res.items.len(), 1);

        let captured = requests.lock().unwrap();
        assert!(captured
            .iter()
            .any(|r| r.target.starts_with("/anime?")
                && r.headers.get("authorization").map(String::as_str) == Some("Bearer fresh-tok")));
        assert!(captured
            .iter()
            .any(|r| r.target.starts_with("/anime/season/")
                && r.headers.get("x-mal-client-id").map(String::as_str) == Some("cid-fallback")));
    }

    #[tokio::test]
    async fn fetch_public_profile_list_paginates_and_normalizes_quirks() {
        let (base_url, requests) = spawn_mock_server(|req| {
            if req.target.contains("offset=0") {
                let mut page: Vec<serde_json::Value> = (0..300)
                    .map(|idx| {
                        serde_json::json!({
                            "status": 6,
                            "score": 0,
                            "num_watched_episodes": 0,
                            "anime_id": 1000 + idx,
                            "anime_title": if idx == 0 { serde_json::json!(86) } else { serde_json::json!(format!("Show {idx}")) },
                            "anime_title_eng": if idx == 0 { serde_json::json!("86 Eighty-Six") } else { serde_json::json!("") },
                            "anime_num_episodes": 11,
                            "anime_airing_status": 1,
                            "anime_image_path": "https://cdn.myanimelist.net/r/192x272/images/anime/1015/138006.jpg?s=abc",
                            "anime_start_date_string": "04-11-21",
                            "anime_end_date_string": null,
                            "genres": [{"name": "Sci-Fi"}, {"name": "Drama"}],
                            "studios": [{"name": "A-1 Pictures"}],
                            "updated_at": 1700000100
                        })
                    })
                    .collect();
                page[1]["anime_airing_status"] = serde_json::json!(3);
                MockResponse::json(200, serde_json::to_string(&page).unwrap())
            } else if req.target.contains("offset=300") {
                MockResponse::json(
                    200,
                    r#"[{
                        "status": 2,
                        "score": 9,
                        "num_watched_episodes": 26,
                        "anime_id": 1,
                        "anime_title": "Cowboy Bebop",
                        "anime_title_eng": "Cowboy Bebop",
                        "anime_num_episodes": 26,
                        "anime_airing_status": 2,
                        "anime_image_path": "https://cdn.myanimelist.net/images/anime/4/19644.jpg",
                        "anime_start_date_string": "04-03-98",
                        "anime_end_date_string": "04-24-99",
                        "genres": [{"name": "Action"}],
                        "updated_at": 1700000200
                    }]"#,
                )
            } else {
                MockResponse::json(404, r#"{"errors":[{"message":"not found"}]}"#)
            }
        })
        .await;

        let entries = fetch_public_profile_list_from(&base_url, "Chrador").await.unwrap();
        assert_eq!(entries.len(), 301);
        assert_eq!(entries[0].title, "86");
        assert_eq!(entries[0].title_english.as_deref(), Some("86 Eighty-Six"));
        assert_eq!(entries[0].status, AnimeStatus::PlanToWatch);
        assert_eq!(entries[0].airing_status, Some(AiringStatus::CurrentlyAiring));
        assert_eq!(entries[0].start_date.as_deref(), Some("2021-04-11"));
        assert_eq!(entries[0].season.as_deref(), Some("spring"));
        assert_eq!(entries[0].season_year, Some(2021));
        assert_eq!(
            entries[0].cover_url.as_deref(),
            Some("https://cdn.myanimelist.net/images/anime/1015/138006.jpg")
        );
        assert_eq!(entries[0].studio.as_deref(), Some("A-1 Pictures"));
        assert_eq!(entries[1].airing_status, Some(AiringStatus::NotYetAired));

        let bebop = entries.last().unwrap();
        assert_eq!(bebop.title, "Cowboy Bebop");
        assert_eq!(bebop.status, AnimeStatus::Completed);
        assert_eq!(bebop.airing_status, Some(AiringStatus::FinishedAiring));
        assert_eq!(bebop.start_date.as_deref(), Some("1998-04-03"));
        assert_eq!(bebop.end_date.as_deref(), Some("1999-04-24"));
        assert_eq!(requests.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn fetch_public_profile_list_reports_private_and_missing_profiles() {
        let (base_url, _) = spawn_mock_server(|req| {
            if req.target.contains("/ghost/") {
                MockResponse::json(404, "{}")
            } else {
                MockResponse::json(400, "{}")
            }
        })
        .await;

        let not_found = fetch_public_profile_list_from(&base_url, "ghost")
            .await
            .unwrap_err()
            .to_string();
        assert!(not_found.contains("not found"));

        let private = fetch_public_profile_list_from(&base_url, "locked")
            .await
            .unwrap_err()
            .to_string();
        assert!(private.contains("private"));
    }

    #[tokio::test]
    async fn fetch_public_manga_list_parses_statuses_chapters_volumes_and_upgrades_covers() {
        let (base_url, requests) = spawn_mock_server(|_req| {
            MockResponse::json(
                200,
                r#"[
                    {
                        "status": 1,
                        "score": 9,
                        "num_read_chapters": 142,
                        "num_read_volumes": 14,
                        "manga_id": 126287,
                        "manga_title": "Sousou no Frieren",
                        "manga_english": "Frieren: Beyond Journey's End",
                        "manga_num_chapters": 0,
                        "manga_num_volumes": 0,
                        "manga_score_val": 8.95,
                        "manga_publishing_status": 1,
                        "manga_image_path": "https://cdn.myanimelist.net/r/192x272/images/manga/3/232128.jpg?s=abc",
                        "manga_start_date_string": "04-28-20",
                        "manga_end_date_string": null,
                        "manga_media_type_string": "Manga",
                        "genres": [{"name": "Adventure"}, {"name": "Fantasy"}],
                        "tags": "peak"
                    },
                    {
                        "status": 2,
                        "score": 10,
                        "num_read_chapters": 64,
                        "num_read_volumes": 9,
                        "manga_id": 25,
                        "manga_title": 86,
                        "manga_english": "",
                        "manga_num_chapters": 64,
                        "manga_num_volumes": 9,
                        "manga_publishing_status": 2,
                        "manga_image_path": "",
                        "manga_start_date_string": "01-01-19",
                        "manga_end_date_string": "12-31-22",
                        "manga_media_type_string": "Manga",
                        "genres": []
                    }
                ]"#,
            )
        })
        .await;

        let entries = fetch_public_manga_list_from(&base_url, "Chrador")
            .await
            .unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].title, "Sousou no Frieren");
        assert_eq!(entries[0].status, MangaStatus::Reading);
        assert_eq!(entries[0].chapters_read, 142);
        assert_eq!(entries[0].chapters_total, None);
        assert_eq!(entries[0].volumes_read, 14);
        assert_eq!(
            entries[0].publishing_status,
            Some(PublishingStatus::CurrentlyPublishing)
        );
        assert_eq!(
            entries[0].cover_url.as_deref(),
            Some("https://cdn.myanimelist.net/images/manga/3/232128.jpg")
        );
        assert_eq!(entries[0].start_date.as_deref(), Some("2020-04-28"));
        assert_eq!(entries[0].mean_score, Some(8.95));

        assert_eq!(entries[1].title, "86");
        assert_eq!(entries[1].mean_score, None);
        assert_eq!(entries[1].status, MangaStatus::Completed);
        assert_eq!(entries[1].chapters_total, Some(64));
        assert_eq!(entries[1].volumes_total, Some(9));
        assert_eq!(entries[1].publishing_status, Some(PublishingStatus::Finished));
        assert_eq!(requests.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn mal_provider_syncs_manga_push_before_pull_and_resolves_conflicts() {
        let store = TokenStore::in_memory();
        store
            .save_json(
                ServiceKind::MyAnimeList,
                &MalTokens {
                    access_token: "acc-token".into(),
                    refresh_token: "ref-token".into(),
                    expires_at: Utc::now().timestamp() + 3600,
                    username: Some("Chrador".into()),
                },
            )
            .unwrap();

        let (base_url, requests) = spawn_mock_server(|req| {
            if req.method == "GET" && req.target.starts_with("/users/@me/mangalist") {
                MockResponse::json(
                    200,
                    r#"{
                        "data": [
                            {
                                "node": {
                                    "id": 2,
                                    "title": "Berserk",
                                    "num_chapters": 0,
                                    "num_volumes": 42,
                                    "status": "currently_publishing",
                                    "media_type": "manga",
                                    "mean": 9.47,
                                    "authors": [{"node": {"first_name": "Kentaro", "last_name": "Miura"}}],
                                    "genres": [{"name": "Action"}, {"name": "Dark Fantasy"}]
                                },
                                "list_status": {
                                    "status": "reading",
                                    "score": 10,
                                    "num_chapters_read": 120,
                                    "num_volumes_read": 12
                                }
                            }
                        ]
                    }"#,
                )
            } else if req.method == "PATCH" && req.target == "/manga/2/my_list_status" {
                MockResponse::json(200, "{}")
            } else {
                MockResponse::json(404, "{}")
            }
        })
        .await;

        let db = Database::open_in_memory().unwrap();
        db.enqueue_manga_sync_op(&PendingMangaSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "2".into(),
            chapters_read: Some(100),
            volumes_read: Some(15),
            status: Some(MangaStatus::Reading),
            score: Some(10.0),
            notes: None,
            is_rereading: None,
            num_times_reread: None,
            queued_at: 1_700_000_000,
        })
        .unwrap();

        let provider = MalProvider::with_endpoints(
            Some("cid".into()),
            store,
            &base_url,
            format!("{base_url}/token"),
        );
        let summary = provider.sync_manga_with_db(&db).await.unwrap();
        assert_eq!(summary.pushed_ops, 1);
        assert_eq!(summary.pulled_entries, 1);
        assert_eq!(summary.conflicts_resolved, 1);

        let reqs = requests.lock().unwrap();
        let manga_get = reqs
            .iter()
            .find(|r| r.method == "GET" && r.target.starts_with("/users/@me/mangalist"))
            .unwrap();
        assert!(
            manga_get.target.contains("nsfw=true"),
            "MAL mangalist sync must include nsfw=true so gray/NSFW manga (e.g. Btooom!) sync mean_score"
        );
        let patch = reqs.iter().find(|r| r.method == "PATCH").unwrap();
        assert!(patch.body.contains("num_chapters_read=120"));
        assert!(patch.body.contains("num_volumes_read=15"));

        let saved = db.list_manga(ServiceKind::MyAnimeList, None).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].title, "Berserk");
        assert_eq!(saved[0].authors, vec!["Kentaro Miura"]);
        assert_eq!(saved[0].mean_score, Some(9.47));
    }

    #[tokio::test]
    async fn fetch_public_profile_auto_detects_day_first_mal_dates_and_preserves_order() {
        let (base_url, requests) = spawn_mock_server(|_req| {
            MockResponse::json(
                200,
                r#"[
                    {
                        "status": 6,
                        "score": 0,
                        "num_watched_episodes": 0,
                        "anime_id": 60001,
                        "anime_title": "The Apothecary Diaries Season 3",
                        "anime_num_episodes": 12,
                        "anime_airing_status": 1,
                        "anime_start_date_string": "02-10-26",
                        "anime_end_date_string": "18-12-26",
                        "genres": []
                    },
                    {
                        "status": 2,
                        "score": 9,
                        "num_watched_episodes": 24,
                        "anime_id": 60002,
                        "anime_title": "Older Update",
                        "anime_num_episodes": 24,
                        "anime_airing_status": 2,
                        "anime_start_date_string": "25-04-24",
                        "anime_end_date_string": "29-09-24",
                        "genres": []
                    }
                ]"#,
            )
        })
        .await;

        let entries = fetch_public_profile_list_from(&base_url, "Chrador")
            .await
            .unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].start_date.as_deref(), Some("2026-10-02"));
        assert_eq!(entries[0].end_date.as_deref(), Some("2026-12-18"));
        assert_eq!(entries[0].season.as_deref(), Some("fall"));
        assert_eq!(entries[0].season_year, Some(2026));
        assert!(entries[0].updated_at > entries[1].updated_at);
        assert!(requests.lock().unwrap()[0].target.contains("order=5"));
    }

    #[test]
    fn parse_jikan_relations_json_extracts_sequels_prequels_and_side_stories() {
        let payload = serde_json::json!({
            "data": [
                {
                    "relation": "Sequel",
                    "entry": [
                        {
                            "mal_id": 59978,
                            "type": "anime",
                            "name": "Sousou no Frieren 2nd Season",
                            "url": "https://myanimelist.net/anime/59978/Sousou_no_Frieren_2nd_Season"
                        }
                    ]
                },
                {
                    "relation": "Adaptation",
                    "entry": [
                        {
                            "mal_id": 126287,
                            "type": "manga",
                            "name": "Sousou no Frieren",
                            "url": "https://myanimelist.net/manga/126287/Sousou_no_Frieren"
                        }
                    ]
                }
            ]
        });

        let items = parse_jikan_relations_json(&payload);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].relation, "Sequel");
        assert_eq!(items[0].mal_id, 59978);
        assert_eq!(items[0].media_type, "anime");
        assert_eq!(items[1].relation, "Adaptation");
        assert_eq!(items[1].media_type, "manga");
    }

    #[tokio::test]
    async fn push_pending_manga_ops_coalesces_and_preserves_failed_ops_for_retry() {
        use std::sync::atomic::{AtomicBool, Ordering};

        let fail_second = std::sync::Arc::new(AtomicBool::new(true));
        let fail_flag = fail_second.clone();

        let (base_url, requests) = spawn_mock_server(move |req| {
            if req.method == "PATCH" && req.target == "/manga/2/my_list_status" {
                MockResponse::json(200, r#"{"status":"reading","num_chapters_read":11}"#)
            } else if req.method == "PATCH" && req.target == "/manga/13/my_list_status" {
                if fail_flag.load(Ordering::SeqCst) {
                    MockResponse::json(503, r#"{"error":"service_unavailable"}"#)
                } else {
                    MockResponse::json(200, r#"{"status":"reading","num_chapters_read":5}"#)
                }
            } else {
                MockResponse::json(404, "{}")
            }
        })
        .await;

        let store = TokenStore::in_memory();
        store
            .save_json(
                ServiceKind::MyAnimeList,
                &MalTokens {
                    access_token: "mal-tok".into(),
                    refresh_token: "mal-ref".into(),
                    expires_at: Utc::now().timestamp() + 3600,
                    username: Some("Chrador".into()),
                },
            )
            .unwrap();

        let provider = MalProvider::with_endpoints(
            Some("cid".into()),
            store,
            base_url.clone(),
            format!("{base_url}/token"),
        );

        let db = crate::db::Database::open_in_memory().unwrap();
        db.enqueue_manga_sync_op(&PendingMangaSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "2".into(),
            chapters_read: Some(10),
            volumes_read: None,
            status: Some(MangaStatus::Reading),
            score: None,
            notes: None,
            is_rereading: None,
            num_times_reread: None,
            queued_at: 100,
        })
        .unwrap();
        db.enqueue_manga_sync_op(&PendingMangaSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "2".into(),
            chapters_read: Some(11),
            volumes_read: Some(2),
            status: None,
            score: Some(9.0),
            notes: None,
            is_rereading: None,
            num_times_reread: None,
            queued_at: 101,
        })
        .unwrap();
        db.enqueue_manga_sync_op(&PendingMangaSyncOp {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: "13".into(),
            chapters_read: Some(5),
            volumes_read: None,
            status: Some(MangaStatus::Reading),
            score: None,
            notes: None,
            is_rereading: None,
            num_times_reread: None,
            queued_at: 102,
        })
        .unwrap();

        assert!(provider.push_pending_manga_ops(&db).await.is_err());

        // Manga 2 succeeded as one coalesced PATCH and was cleared; manga 13 remains queued.
        let remaining = db
            .list_pending_manga_sync_ops(ServiceKind::MyAnimeList)
            .unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].service_id, "13");

        {
            let reqs = requests.lock().unwrap();
            let m2_reqs: Vec<_> = reqs
                .iter()
                .filter(|r| r.target == "/manga/2/my_list_status")
                .collect();
            assert_eq!(m2_reqs.len(), 1);
            assert!(m2_reqs[0].body.contains("num_chapters_read=11"));
            assert!(m2_reqs[0].body.contains("num_volumes_read=2"));
            assert!(m2_reqs[0].body.contains("score=9"));
        }

        // Back online -> retry drains manga 13.
        fail_second.store(false, Ordering::SeqCst);
        let drained = provider.push_pending_manga_ops(&db).await.unwrap();
        assert_eq!(drained, 1);
        assert!(db
            .list_pending_manga_sync_ops(ServiceKind::MyAnimeList)
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn mal_fetch_season_forwards_page_offset_and_parses_paging_next() {
        let (base_url, requests) = spawn_mock_server(|_req| {
            MockResponse::json(
                200,
                r#"{
                    "data": [{
                        "node": {
                            "id": 52991,
                            "title": "Sousou no Frieren",
                            "num_episodes": 28,
                            "mean": 9.3
                        }
                    }],
                    "paging": {
                        "next": "https://api.myanimelist.net/v2/anime/season/2023/fall?offset=60&limit=30"
                    }
                }"#,
            )
        })
        .await;

        let provider = MalProvider::with_endpoints(
            Some("cid-test".into()),
            TokenStore::in_memory(),
            base_url.clone(),
            format!("{base_url}/token"),
        );

        let page = provider
            .fetch_season(&SeasonQuery {
                year: 2023,
                season: "fall".into(),
                page: Some(2),
            })
            .await
            .unwrap();

        assert_eq!(page.items.len(), 1);
        assert_eq!(page.current_page, 2);
        assert_eq!(page.per_page, 30);
        assert!(page.has_next_page);
        assert_eq!(page.last_page, None);

        let captured = requests.lock().unwrap();
        assert!(captured
            .iter()
            .any(|r| r.target.contains("limit=30") && r.target.contains("offset=30")));
    }

    #[test]
    fn parse_jikan_characters_json_sorts_main_first_and_picks_japanese_seiyuu() {
        let payload = serde_json::json!({
            "data": [
                {
                    "character": {
                        "mal_id": 200,
                        "name": "Stark",
                        "images": { "jpg": { "image_url": "https://img/stark.jpg" } }
                    },
                    "role": "Supporting",
                    "voice_actors": [
                        { "language": "English", "person": { "mal_id": 9, "name": "English VA" } },
                        { "language": "Japanese", "person": { "mal_id": 10, "name": "Kobayashi, Chiaki", "images": { "jpg": { "image_url": "https://img/va10.jpg" } } } }
                    ]
                },
                {
                    "character": {
                        "mal_id": 100,
                        "name": "Frieren",
                        "images": { "webp": { "image_url": "https://img/frieren.webp" } }
                    },
                    "role": "Main",
                    "voice_actors": [
                        { "language": "Japanese", "person": { "mal_id": 11, "name": "Tanezaki, Atsumi", "images": { "jpg": { "image_url": "https://img/va11.jpg" } } } }
                    ]
                }
            ]
        });

        let chars = parse_jikan_characters_json(&payload);
        assert_eq!(chars.len(), 2);
        assert_eq!(chars[0].name, "Frieren");
        assert_eq!(chars[0].role, "Main");
        assert_eq!(chars[0].voice_actor_name.as_deref(), Some("Tanezaki, Atsumi"));
        assert_eq!(chars[1].name, "Stark");
        assert_eq!(chars[1].voice_actor_name.as_deref(), Some("Kobayashi, Chiaki"));
    }
}
