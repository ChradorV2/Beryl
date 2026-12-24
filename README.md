<div align="center">

<img src="src-tauri/icons/icon.png" width="112" height="112" alt="Beryl Icon" />

# Beryl

**Fast, local-first Windows desktop anime and manga tracker with automatic playback detection, MyAnimeList sync, and qBittorrent integration.**

[![Latest Release](https://img.shields.io/github/v/release/ChradorV2/Beryl?color=38A3B8&label=Release&style=for-the-badge)](https://github.com/ChradorV2/Beryl/releases/latest)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/ChradorV2/Beryl/releases/latest)
[![Built with Tauri + Rust](https://img.shields.io/badge/Built%20with-Tauri%20v2%20%2B%20Rust-DEA584?style=for-the-badge&logo=rust&logoColor=black)](https://v2.tauri.app/)
[![Local First](https://img.shields.io/badge/Storage-100%25%20Local%20SQLite-7289DA?style=for-the-badge)](#local-first-privacy--storage)
[![MyAnimeList](https://img.shields.io/badge/Sync-MyAnimeList%20API%20v2-34B37E?style=for-the-badge)](#features)

Keep your anime and manga library organized in one quiet desktop workspace — **automatic episode detection in desktop media players, live local folder tracking, MyAnimeList two-way sync, seasonal discovery, and built-in nyaa.si torrent handoff with live qBittorrent progress.**

[**⬇ Download Installer (`v1.1.10`)**](https://github.com/ChradorV2/Beryl/releases/latest) · [**📦 Portable ZIP**](https://github.com/ChradorV2/Beryl/releases/latest) · [**✨ Features**](#features) · [**🛠️ Build from Source**](#building-from-source)

</div>

---

## ✨ Why Beryl?

```text
Episode played in mpv / MPC-HC / VLC / PotPlayer
└── Beryl detects title + episode automatically
    ├── Pushes native Windows toast (optional mute / disable)
    ├── Starts pause-aware countdown in Currently Watching
    ├── Updates local SQLite + syncs to MyAnimeList (with Undo toast)
    └── Records timestamped entry in History & Statistics
```

| Highlight | What It Means for You |
| --- | --- |
| ⚡ **Native Tauri v2 + Rust Core** | Fast startup, low memory footprint, native Windows system tray support, and zero browser tab clutter. |
| 🎯 **Automatic Playback Recognition** | Detects active anime episodes in desktop players (`MPC-HC`, `mpv`, `VLC`, `PotPlayer`, and Windows SMTC) with configurable delay, pause awareness, and native notifications. |
| 📚 **Anime & Manga Tracking** | Full MyAnimeList status buckets, 1–10 gem-coded scoring, rewatch/reread counters, synopses, related entries, finish-date sorting, and airing finale estimates. |
| 📂 **Local Library Scanner & Watcher** | Watches your anime folders in real time, matches files automatically (with per-title alias & folder overrides), displays dual watched/local progress bars, and launches the next unwatched episode in one click. |
| 🧲 **Nyaa.si Search & qBittorrent Queue** | Search releases with live fansub/resolution filters, inspect torrent details without leaving the app, batch-download with multiselect, and monitor live download progress right in the sidebar. |
| 🔒 **100% Local-First & Private** | All library data, history, and cached artwork live locally on your PC in SQLite. No third-party backend server, no accounts required for Local Only mode, and zero telemetry. |

---

## 🎯 Features

| Area | Capabilities |
| --- | --- |
| ▶️ **Currently Watching & Reading** | Live **Now Playing** banner (with idle indicator, pause-aware countdown, `Update Now`, and `Dismiss`), quick `-1` / `+1` episode, chapter, and volume controls, one-click `Play Ep N`, and right-click context menus. |
| 📋 **Anime & Manga Lists** | All 5 MyAnimeList buckets (`Watching/Reading`, `Completed`, `On Hold`, `Dropped`, `Plan to Watch/Read`), airing sub-filters, grid & list views, `Last Updated` / `Finish Date` / `Score` / `Progress` / `Title` / `Season` sorting, and expanded detail cards with MAL synopses and related entries. |
| 🧭 **Discover & For You** | Seasonal anime browser with year steppers, Top Anime & Top Manga charts, multi-genre catalog search, and personalized **For You** recommendations for both anime and manga (automatically excluding titles already completed or dropped). |
| 📊 **History & Statistics** | Timestamped activity log for every manual, auto-tracked, and synced change alongside side-by-side Anime & Manga KPIs, status breakdowns, 1–10 score charts, and top genres. |
| 🧲 **Torrents & Downloads** | Built-in `nyaa.si` search with 10-minute inactivity cache, fansub/resolution/trust filters, clickable detail modal, Taiga-style multiselect batch handoff, System Magnet Handler or qBittorrent WebUI API integration, and a compact live download queue in the sidebar. |
| 🔄 **In-App GitHub Updates** | Built-in version display and one-click **Check for Updates** / **Update Client** right in **Settings** powered by GitHub Releases. |

> [!TIP]
> **Quick Navigation Shortcuts**
> - **Middle-click** any anime or manga card to open its MyAnimeList page directly in your browser.
> - **Right-click** any anime card for quick actions: play next episode, open local folder, search on Nyaa, open on MAL, or start a rewatch.
> - **Click the sidebar download queue** while qBittorrent is downloading to jump straight to **Torrents → Downloads**.

---

## 🔒 Local-First Privacy & Storage

Beryl runs entirely on your machine with no hosted backend server:

| Data | Location | Notes |
| --- | --- | --- |
| **SQLite Database** | `%LocalAppData%\Beryl\data.db` | Stores anime/manga lists, history, settings, overrides, and offline sync queue. |
| **Artwork Cache** | `%LocalAppData%\Beryl\cache\` | Locally cached cover posters and banners; inspectable and clearable from Settings. |
| **OAuth Tokens** | `%LocalAppData%\Beryl\tokens\` *(Windows DPAPI)* | MyAnimeList OAuth 2.0 PKCE tokens are encrypted with Windows DPAPI (bound to your Windows account), never stored in plain text. |

In the **Portable ZIP**, all three (`data.db`, `cache/`, `tokens/`) are stored right inside the portable folder's `data/` directory beside `beryl.exe`.

Network access is used only when syncing with MyAnimeList, fetching catalog/metadata (MAL, AniList GraphQL, Jikan), searching `nyaa.si`, talking to your local qBittorrent WebUI, or checking GitHub Releases for updates.

> [!NOTE]
> **Sync Service Scope**
> Beryl currently supports **MyAnimeList** (OAuth 2.0 PKCE) and **Local Only** mode. AniList and Kitsu support are planned for a future release.

---

## 🧲 Optional qBittorrent WebUI Setup

Beryl works out of the box with Windows' default magnet handler, or you can connect **qBittorrent WebUI** for direct one-click handoff, live sidebar download progress, and automatic library rescans on completion:

1. In qBittorrent, open **Tools → Options → Web UI** and enable **Web User Interface (Remote control)**.
2. Set a username and password (or enable **Bypass authentication for clients on localhost**).
3. In Beryl, open **Settings → Torrents**, select **qBittorrent WebUI API**, enter `http://127.0.0.1:8080`, pick your optional **Save Path** via the folder picker, and save.

---

## 📥 Installation & Updates

Download the latest Windows x64 build from [**GitHub Releases**](https://github.com/ChradorV2/Beryl/releases/latest):

- **Windows Installer *(Recommended)*:** `Beryl_1.1.10_x64-setup.exe` (NSIS) or `Beryl_1.1.10_x64_en-US.msi`
- **Portable ZIP:** `Beryl_1.1.10_x64-portable.zip` — extract anywhere and run `beryl.exe` (stores database, artwork cache, and tokens inside its own `data/` folder)

To update later, open **Settings**, click **Check for Updates**, and click **Update Client** when a new release is available.

---

## 🛠️ Building from Source

### Prerequisites
- **Windows 10 / 11 (`x86_64`)**
- [Node.js](https://nodejs.org/) (v20+)
- [Rust](https://rustup.rs/) (stable MSVC toolchain) & [Tauri v2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows)

### Commands

```powershell
# Install frontend dependencies
npm install

# Run in development mode (Vite + Tauri desktop window)
npm run tauri -- dev

# Run frontend and Rust unit test suites
npm test -- --run
Set-Location src-tauri; cargo test; Set-Location ..

# Build production Windows executable & installers (NSIS + MSI)
npm run tauri -- build
```

Compiled binaries are output to `src-tauri\target\release\beryl.exe` and installers to `src-tauri\target\release\bundle\`.
