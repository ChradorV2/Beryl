pub mod nyaa;
pub mod qbittorrent;
pub mod system;

use anyhow::Result;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};

/// Describes the capabilities of a [`TorrentHandler`] implementation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TorrentCapabilities {
    pub name: String,
    pub supports_save_path: bool,
    pub supports_embedded_progress: bool,
}

/// Pluggable handoff interface for launching magnet links or `.torrent` URLs.
#[async_trait]
pub trait TorrentHandler: Send + Sync {
    /// Human-readable handler name (e.g. `"System Default"` or `"qBittorrent"`).
    fn name(&self) -> &'static str;

    /// Hands off a `magnet:` URI to the torrent client, optionally requesting `save_path`.
    async fn handoff_magnet(&self, magnet: &str, save_path: Option<&str>) -> Result<()>;

    /// Hands off an `http://` or `https://` `.torrent` file URL to the torrent client.
    async fn handoff_torrent_file(&self, url: &str, save_path: Option<&str>) -> Result<()>;

    /// Returns whether this handler supports embedded download progress tracking.
    fn supports_embedded_progress(&self) -> bool {
        false
    }

    /// Returns full capability metadata for this handler.
    fn capabilities(&self) -> TorrentCapabilities {
        TorrentCapabilities {
            name: self.name().to_string(),
            supports_save_path: false,
            supports_embedded_progress: self.supports_embedded_progress(),
        }
    }
}
