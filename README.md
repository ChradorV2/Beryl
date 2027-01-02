<div align="center">

<img src="src-tauri/icons/icon.png" width="72" height="72" alt="Beryl" />

# Beryl

Windows desktop anime and manga tracker with automatic media player detection, local folder tracking, offline recommendations, and MyAnimeList sync

[![Release](https://img.shields.io/github/v/release/ChradorV2/Beryl?style=flat-square&label=Release&labelColor=141F27&color=38A3B8)](https://github.com/ChradorV2/Beryl/releases/latest)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-1B2933?style=flat-square&labelColor=141F27)](https://github.com/ChradorV2/Beryl/releases/latest)
[![Stack](https://img.shields.io/badge/Built%20with-Tauri%20v2%20%2B%20Rust-1B2933?style=flat-square&labelColor=141F27)](https://v2.tauri.app/)
[![Storage](https://img.shields.io/badge/Storage-Local%20SQLite-1B2933?style=flat-square&labelColor=141F27)](#local-first-storage)

**[Download Installer (`v1.1.13`)](https://github.com/ChradorV2/Beryl/releases/latest)** &nbsp;&middot;&nbsp; [Portable ZIP](https://github.com/ChradorV2/Beryl/releases/latest)

<br />

<img src=".github/screenshots/currently-watching.jpg" alt="Beryl Currently Watching view showing Now Playing detection, dual watched and local progress bars, and Play Ep buttons" width="100%" />

<sub>Currently Watching with live media player status, dual watched/local progress bars, quick episode steppers, and Grid / List / Table views</sub>

</div>

---

## Automatic Playback Detection & Local Library

Beryl runs natively on Windows via Tauri v2 and Rust with system tray support, watching both your media player and your local anime folders in real time.

<table>
<tr>
<td valign="top">
<ul>
<li><strong>16 desktop players and 8 optional browsers</strong> recognized out of the box (<code>MPC-HC</code>, <code>MPC-BE</code>, <code>mpv</code>, <code>mpv.net</code>, <code>VLC</code>, <code>PotPlayer</code>, <code>SMPlayer</code>, <code>Kodi</code>, and Windows SMTC), plus custom allowed and blocked process lists.</li>
<li><strong>Configurable update behavior:</strong> set a pause-aware countdown delay, choose silent auto-update with an Undo toast or manual confirmation, and toggle or mute native Windows notifications.</li>
<li><strong>Live folder scanning:</strong> dual progress bars show episodes watched alongside episodes already on disk, with a local file count badge on each poster.</li>
<li><strong>Context-aware card button:</strong> clicks launch the next unwatched episode (<code>Play Ep 5</code>) when the file is on disk, or search for it on <code>nyaa.si</code> (<code>Grab Ep 1</code>) when it is missing.</li>
<li><strong>Airing schedule &amp; finale estimates:</strong> ongoing shows display aired episode progress, estimated final air date, and weeks left directly on the card.</li>
<li><strong>Flexible library views:</strong> browse Anime and Manga lists across all 5 MyAnimeList status buckets in Grid, List, or Table layouts, sorted by last updated, finish date, score, progress, title, or season.</li>
</ul>
</td>
<td width="240" align="center" valign="top">
<img src=".github/screenshots/airing-card.jpg" alt="Anime card showing Episode 13/25 aired, Est. final Mar 23, 12 weeks left, and Grab Ep 1 button" width="225" />
<br />
<sub>Airing countdown and one-click <code>Grab Ep 1</code></sub>
</td>
</tr>
</table>

<p align="center">
<img src=".github/screenshots/recognition-settings.jpg" alt="Settings Recognition screen showing 16 video players, countdown slider, silent auto-update with Undo toast, and in-app updater" width="100%" />
<br />
<sub>Settings &rarr; Recognition with player toggles, custom process filters, countdown controls, and in-app GitHub Releases updater</sub>
</p>

---

## Tracking Details, Local Tags & Matching Overrides

Opening any title in your library brings up auto-saving tracking controls alongside local organization tools that stay on your machine.

- Track status, watched count with estimated time remaining (`~2.4h left`), 1–10 gem-coded score, start and finish dates, rewatch count, and personal notes.
- Organize shows with **Local Tags & Shortlists** (`Watch next`, `Waiting for BD`, `Comfort`, `With friends`, or custom tags) stored strictly in your local SQLite database.
- Fix tricky folder names or multi-cour numbering with **Manual Matching Overrides** to pin a local folder, apply an episode offset, add ignore patterns, or set custom title aliases.
- Browse **Related Entries** with tracked status badges, **Characters & Voice Actors (Seiyuu)**, per-title **History**, local episode files, and **Similar by theme & synopsis** matches.

<table>
<tr>
<td width="50%" align="center" valign="top">
<img src=".github/screenshots/detail-tracking.jpg" alt="Title detail modal showing auto-saving progress, remaining time, rewatch counter, notes, and Local Tags and Shortlists" width="100%" />
<br />
<sub>Auto-saving progress, remaining watch time, notes, and Local Tags &amp; Shortlists</sub>
</td>
<td width="50%" align="center" valign="top">
<img src=".github/screenshots/detail-overrides.jpg" alt="Title detail modal showing Related Entries, Characters and Seiyuu, Manual Matching Overrides, Local Episodes, and Similar by theme and synopsis" width="100%" />
<br />
<sub>Related entries, Manual Matching Overrides, local files, and Similar by theme &amp; synopsis</sub>
</td>
</tr>
</table>

---

## Local "For You" Recommendations

Beryl computes content-based recommendations for both **Anime** and **Manga** locally from your own list by matching weighted theme tags, genres, and synopsis similarity.

- Each card displays a `% match` score, shared theme tags, and the specific title behind the pick (`Because you liked...`).
- Switch to **Similar to...** to pivot from any single show, and add picks directly to **Watching** or **Plan to Watch** or jump straight to `nyaa.si`.
- Completed and dropped titles are filtered out automatically.

<p align="center">
<img src=".github/screenshots/for-you.jpg" alt="For You page showing local content-based anime recommendations with percentage match scores, theme tags, and Because you liked explanations" width="100%" />
<br />
<sub>Offline content-based recommendations with match percentages and per-title reasoning</sub>
</p>

---

## Discover, Seasonal Lineups & Torrents

Browse seasonal charts, top rankings, and multi-filter catalog search for both anime and manga without opening a browser.

- **Seasonal browser:** step through Winter, Spring, Summer, and Fall charts by year, check **Upcoming** releases, track **My Season Lineup**, and toggle **Hide on list** to filter out shows you already follow.
- **Multi-filter search:** filter by format, length, season, year, airing status, sort order, and genre chips, with `In List` status shown directly on each card.
- **Prequel warnings:** opening a sequel in Discover flags missing prerequisites (`Requires prequel`) alongside Trailer / PV links and related entries.
- **Integrated `nyaa.si` & qBittorrent workflow:** search releases from any card or the **Torrents** tab with fansub, resolution, and trust filters, inspect torrent details in-app, batch-send via multiselect, and track active qBittorrent downloads from the sidebar with automatic library rescans when downloads finish.

<table>
<tr>
<td width="50%" align="center" valign="top">
<img src=".github/screenshots/discover-seasons.jpg" alt="Discover Seasons view with season tabs, year stepper, Upcoming, My Season Lineup, and Hide on list toggle" width="100%" />
<br />
<sub>Seasonal browser with Upcoming, My Season Lineup, and Hide on list</sub>
</td>
<td width="50%" align="center" valign="top">
<img src=".github/screenshots/discover-search.jpg" alt="Discover Anime Search with format, length, season, year, airing status, and genre filters" width="100%" />
<br />
<sub>Multi-filter Anime Search with inline In List badges</sub>
</td>
</tr>
</table>

<p align="center">
<img src=".github/screenshots/discover-prequel-modal.jpg" alt="Discover modal for Black Clover 2nd Season showing Requires prequel warning, Trailer PV, Find on Nyaa, and Related Entries" width="100%" />
<br />
<sub>Discover detail modal with Requires prequel warning, Trailer / PV, Find on Nyaa, and related entries</sub>
</p>

---

## Activity Heatmap & Statistics

Every manual edit, automatic playback update, and sync event is logged to **History** and summarized on **Statistics**.

- The 12-month **Watch & Read Activity** heatmap tracks episodes watched, chapters read, active days, and your longest streak from local history.
- Side-by-side anime and manga panels break down total titles, episodes watched, days watched, mean score, status distribution, 1–10 score counts, and top genres.

<p align="center">
<img src=".github/screenshots/statistics.jpg" alt="Statistics page showing 12-month Watch and Read Activity heatmap, streaks, KPI cards, status distribution bar, score chart, and top genres" width="100%" />
<br />
<sub>12-month activity heatmap, streak metrics, status breakdown, score distribution, and top genres</sub>
</p>

---

## Quick Mouse Actions

- **Middle-click** any anime or manga card to open its MyAnimeList page in your default browser.
- **Right-click** any anime card to play the next episode, open its local folder, search on Nyaa, open on MyAnimeList, or start a rewatch.
- **Click the sidebar download queue** during an active qBittorrent transfer to jump straight to **Torrents &rarr; Downloads**.

---

## Local-First Storage

All library state, history, and cached artwork stay on your PC with no hosted backend server and zero telemetry.

| Data | Location | Notes |
| --- | --- | --- |
| SQLite Database | `%LocalAppData%\Beryl\data.db` | Anime and manga lists, local tags, history, settings, matching overrides, and offline sync queue |
| Artwork Cache | `%LocalAppData%\Beryl\cache\` | Cached cover posters and banners, inspectable and clearable from Settings |
| OAuth Tokens | `%LocalAppData%\Beryl\tokens\` | MyAnimeList OAuth 2.0 PKCE tokens encrypted with Windows DPAPI (bound to your Windows account) |

In the **Portable ZIP**, all three live inside a `data/` directory beside `beryl.exe`.

Network requests happen only when syncing with MyAnimeList, loading catalog or metadata (MyAnimeList, AniList GraphQL, Jikan), searching `nyaa.si`, talking to your local qBittorrent WebUI, or checking GitHub Releases for updates.

> [!NOTE]
> Beryl supports **MyAnimeList** (OAuth 2.0 PKCE) and **Local Only** mode. AniList and Kitsu sync are planned for a future release.

---

## Installation & Updates

Download the latest Windows x64 build from [GitHub Releases](https://github.com/ChradorV2/Beryl/releases/latest):

- **Windows Installer:** `Beryl_1.1.13_x64-setup.exe` (NSIS) or `Beryl_1.1.13_x64_en-US.msi` (MSI)
- **Portable ZIP:** `Beryl_1.1.13_x64-portable.zip` — extract anywhere and run `beryl.exe`

To update later, open **Settings**, click **Check for Updates**, and click **Update Client**.

### Optional qBittorrent WebUI Setup

Beryl uses Windows' default magnet handler out of the box. To enable direct one-click handoff, live sidebar download progress, and automatic library rescans on completion:

1. In qBittorrent, open **Tools &rarr; Options &rarr; Web UI** and enable **Web User Interface (Remote control)**.
2. Set a username and password, or enable **Bypass authentication for clients on localhost**.
3. In Beryl, open **Settings &rarr; Torrents**, choose **qBittorrent WebUI API**, enter `http://127.0.0.1:8080`, set an optional **Save Path**, and save.

---

## Building from Source

### Prerequisites

- Windows 10 / 11 (`x86_64`)
- [Node.js](https://nodejs.org/) (v20+)
- [Rust](https://rustup.rs/) (stable MSVC toolchain) and [Tauri v2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows)

### Commands

```powershell
# Install frontend dependencies
npm install

# Run in development mode (Vite + Tauri desktop window)
npm run tauri -- dev

# Run frontend and Rust unit test suites
npm test -- --run
Set-Location src-tauri; cargo test; Set-Location ..

# Build production Windows executable and installers (NSIS + MSI)
npm run tauri -- build
```

Compiled binaries are written to `src-tauri\target\release\beryl.exe` and installers to `src-tauri\target\release\bundle\`.
