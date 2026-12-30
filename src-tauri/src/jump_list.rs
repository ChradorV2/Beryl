use std::sync::Arc;

use anyhow::Result;

use crate::db::Database;
use crate::models::AnimeStatus;

pub const JUMP_LIST_MAX_ITEMS: usize = 6;
pub const PLAY_EPISODE_FLAG: &str = "--play-episode";
pub const PIPE_PLAY_EPISODE_PREFIX: &str = "PLAY_EPISODE:";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JumpListTarget {
    pub anime_id: i64,
    pub title: String,
    pub episode: u32,
    pub file_path: String,
}

/// Collects up to `max_items` top `Currently Watching` entries that have a ready next local episode.
pub fn collect_jump_list_targets(db: &Database, max_items: usize) -> Vec<JumpListTarget> {
    if max_items == 0 {
        return Vec::new();
    }
    let Ok(settings) = db.load_settings() else {
        return Vec::new();
    };
    let Ok(watching) = db.list_anime(settings.active_service, Some(AnimeStatus::Watching)) else {
        return Vec::new();
    };

    let mut targets = Vec::new();
    for entry in watching {
        if targets.len() >= max_items {
            break;
        }
        let next_ep = entry.episodes_watched.saturating_add(1);
        if let Some(total) = entry.episodes_total {
            if total > 0 && next_ep > total {
                continue;
            }
        }
        let Ok(files) = db.list_local_episodes(entry.id) else {
            continue;
        };
        if let Some(file) = files.into_iter().find(|f| f.episode_number == next_ep) {
            targets.push(JumpListTarget {
                anime_id: entry.id,
                title: entry.title,
                episode: next_ep,
                file_path: file.file_path,
            });
        }
    }
    targets
}

pub fn format_jump_list_label(target: &JumpListTarget) -> String {
    let truncated = crate::truncate_tray_title(&target.title, 44);
    format!("Play Ep {} — {}", target.episode, truncated)
}

pub fn format_jump_list_args(anime_id: i64, episode: u32) -> String {
    format!("{PLAY_EPISODE_FLAG} {anime_id} {episode}")
}

/// Parses `--play-episode <anime_id> <episode>` from CLI arguments.
pub fn parse_play_episode_arg(args: &[String]) -> Option<(i64, u32)> {
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == PLAY_EPISODE_FLAG {
            let anime_id = iter.next()?.trim().parse::<i64>().ok()?;
            let episode = iter.next()?.trim().parse::<u32>().ok()?;
            if episode >= 1 {
                return Some((anime_id, episode));
            }
        }
    }
    None
}

/// Formats a single-instance named pipe payload for a Jump List episode launch.
pub fn format_pipe_play_episode_payload(anime_id: i64, episode: u32) -> String {
    format!("{PIPE_PLAY_EPISODE_PREFIX}{anime_id}:{episode}")
}

/// Parses a single-instance named pipe payload sent by a Jump List invocation.
pub fn parse_pipe_play_episode_payload(payload: &str) -> Option<(i64, u32)> {
    let rest = payload.trim().strip_prefix(PIPE_PLAY_EPISODE_PREFIX)?;
    let (id_str, ep_str) = rest.split_once(':')?;
    let anime_id = id_str.trim().parse::<i64>().ok()?;
    let episode = ep_str.trim().parse::<u32>().ok()?;
    (episode >= 1).then_some((anime_id, episode))
}

/// Resolves and opens the local video file for `(anime_id, episode)`.
pub fn play_episode_by_id(db: &Database, anime_id: i64, episode: u32) -> Result<String> {
    let files = db.list_local_episodes(anime_id)?;
    let target = files
        .into_iter()
        .find(|f| f.episode_number == episode)
        .ok_or_else(|| {
            anyhow::anyhow!("Episode {episode} for anime {anime_id} is no longer available locally")
        })?;
    let validated = crate::commands::validate_local_episode_path(db, &target.file_path)?;
    tauri_plugin_opener::open_path(&validated, None::<&str>)
        .map_err(|e| anyhow::anyhow!("failed to launch episode: {e}"))?;
    Ok(validated)
}

/// Refreshes the Windows Taskbar Jump List on a background blocking thread.
pub fn refresh_jump_list_async(db: Arc<Database>) {
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let targets = collect_jump_list_targets(&db, JUMP_LIST_MAX_ITEMS);
            if let Err(err) = update_windows_jump_list(&targets) {
                eprintln!("jump list refresh skipped: {err}");
            }
        });
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = db;
    }
}

#[cfg(target_os = "windows")]
pub fn update_windows_jump_list(targets: &[JumpListTarget]) -> Result<()> {
    use windows::core::{Interface, GUID, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{PROPERTYKEY, RPC_E_CHANGED_MODE};
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{
        DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink,
    };

    const PKEY_TITLE: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0xF29F85E0_4FF9_1068_AB91_08002B27B3D9),
        pid: 2,
    };

    let exe_path = std::env::current_exe()?;
    let exe_hstring = HSTRING::from(exe_path.as_os_str());
    let aumid_hstring = HSTRING::from(crate::commands::BERYL_AUMID);
    let category_hstring = HSTRING::from("Continue Watching");

    unsafe {
        let init_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = init_hr.is_ok();
        if init_hr.is_err() && init_hr != RPC_E_CHANGED_MODE {
            return Err(anyhow::anyhow!("CoInitializeEx failed: {init_hr:?}"));
        }

        let result = (|| -> Result<()> {
            let dest_list: ICustomDestinationList =
                CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
            dest_list.SetAppID(PCWSTR(aumid_hstring.as_ptr()))?;

            let mut max_slots: u32 = 0;
            let _removed: IObjectArray = dest_list.BeginList(&mut max_slots)?;

            let limit = (max_slots as usize).min(targets.len());
            if limit > 0 {
                let collection: IObjectCollection =
                    CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;

                for target in targets.iter().take(limit) {
                    let link: IShellLinkW =
                        CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                    let args_hstring =
                        HSTRING::from(format_jump_list_args(target.anime_id, target.episode));
                    let desc_hstring = HSTRING::from(format!(
                        "Play Episode {} of {}",
                        target.episode, target.title
                    ));
                    let label = format_jump_list_label(target);

                    link.SetPath(PCWSTR(exe_hstring.as_ptr()))?;
                    link.SetArguments(PCWSTR(args_hstring.as_ptr()))?;
                    link.SetDescription(PCWSTR(desc_hstring.as_ptr()))?;
                    link.SetIconLocation(PCWSTR(exe_hstring.as_ptr()), 0)?;

                    let prop_store: IPropertyStore = link.cast()?;
                    let title_prop = PROPVARIANT::from(label.as_str());
                    prop_store.SetValue(&PKEY_TITLE, &title_prop)?;
                    prop_store.Commit()?;

                    collection.AddObject(&link)?;
                }

                let array: IObjectArray = collection.cast()?;
                dest_list.AppendCategory(PCWSTR(category_hstring.as_ptr()), &array)?;
            }

            dest_list.CommitList()?;
            Ok(())
        })();

        if should_uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AnimeEntry, LocalEpisode, ServiceKind};

    fn make_watching(service_id: &str, title: &str, watched: u32, total: Option<u32>) -> AnimeEntry {
        AnimeEntry {
            id: 0,
            service: ServiceKind::MyAnimeList,
            service_id: service_id.into(),
            mal_id: service_id.parse().ok(),
            title: title.into(),
            title_english: None,
            title_native: None,
            synonyms: Vec::new(),
            status: AnimeStatus::Watching,
            episodes_watched: watched,
            episodes_total: total,
            score: 0.0,
            mean_score: None,
            synopsis: None,
            genres: Vec::new(),
            studio: None,
            season: None,
            season_year: None,
            cover_url: None,
            banner_url: None,
            local_episodes: Vec::new(),
            notes: None,
            updated_at: 100,
            airing_status: None,
            start_date: None,
            end_date: None,
            next_airing_episode: None,
            next_airing_at: None,
            is_rewatching: false,
            num_times_rewatched: 0,
            user_start_date: None,
            user_finish_date: None,
            media_type: None,
            broadcast_day: None,
            broadcast_time: None,
            custom_tags: Vec::new(),
        }
    }

    #[test]
    fn collects_ready_next_episodes_for_jump_list_and_parses_cli_and_pipe_args() {
        let db = Database::open_in_memory().unwrap();
        let id1 = db
            .upsert_anime(&make_watching("1", "Frieren: Beyond Journey's End", 4, Some(28)))
            .unwrap();
        let id2 = db
            .upsert_anime(&make_watching("2", "Dungeon Meshi", 10, Some(24)))
            .unwrap();
        let id3 = db
            .upsert_anime(&make_watching("3", "Finished Watching", 12, Some(12)))
            .unwrap();

        db.replace_local_episodes(
            id1,
            &[LocalEpisode {
                anime_id: id1,
                episode_number: 5,
                file_path: r"D:\Anime\Frieren\05.mkv".into(),
                file_size: 100,
            }],
        )
        .unwrap();
        db.replace_local_episodes(
            id2,
            &[LocalEpisode {
                anime_id: id2,
                episode_number: 9,
                file_path: r"D:\Anime\DungeonMeshi\09.mkv".into(),
                file_size: 100,
            }],
        )
        .unwrap();
        db.replace_local_episodes(
            id3,
            &[LocalEpisode {
                anime_id: id3,
                episode_number: 13,
                file_path: r"D:\Anime\Finished\13.mkv".into(),
                file_size: 100,
            }],
        )
        .unwrap();

        let targets = collect_jump_list_targets(&db, JUMP_LIST_MAX_ITEMS);
        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].anime_id, id1);
        assert_eq!(targets[0].episode, 5);
        assert!(format_jump_list_label(&targets[0]).starts_with("Play Ep 5 — Frieren"));

        let args = vec![
            "beryl.exe".into(),
            PLAY_EPISODE_FLAG.into(),
            id1.to_string(),
            "5".into(),
        ];
        assert_eq!(parse_play_episode_arg(&args), Some((id1, 5)));
        assert_eq!(parse_play_episode_arg(&["beryl.exe".into()]), None);

        let payload = format_pipe_play_episode_payload(id1, 5);
        assert_eq!(parse_pipe_play_episode_payload(&payload), Some((id1, 5)));
        assert_eq!(parse_pipe_play_episode_payload("ACTIVATE"), None);
    }
}
