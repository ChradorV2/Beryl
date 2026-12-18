#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedMedia {
    pub title: String,
    pub episode: Option<u32>,
    pub season: Option<u32>,
    pub release_group: Option<String>,
    pub is_special: bool,
}

const PLAYER_SUFFIXES: &[&str] = &[
    " - media player classic - home cinema",
    " - media player classic home cinema",
    " - media player classic",
    " - vlc media player",
    " - windows media player",
    " - media player",
    " - daum potplayer",
    " - potplayer",
    " - mpc-hc64",
    " - mpc-hc",
    " - mpc-be64",
    " - mpc-be",
    " - mpc-qt",
    " - mpv.net",
    " - mpv",
    " - smplayer",
    " - kmplayer",
    " - gom player",
    " - screenbox",
    " - haruna",
];

const VIDEO_EXTENSIONS: &[&str] = &[".mkv", ".mp4", ".avi", ".webm", ".mov"];

const NOISE_TOKENS: &[&str] = &[
    "1080p",
    "720p",
    "480p",
    "2160p",
    "4k",
    "x264",
    "x265",
    "h264",
    "h265",
    "h.264",
    "h.265",
    "hevc",
    "avc",
    "10bit",
    "8bit",
    "10-bit",
    "flac",
    "aac",
    "web-dl",
    "webrip",
    "bdrip",
    "bluray",
    "dvdrip",
    "hdtv",
    "dual-audio",
    "multi",
    "uncensored",
    "repack",
    "proper",
];

/// Parses a media filename or player window title into structured anime metadata.
pub fn parse_media_title(raw: &str) -> ParsedMedia {
    parse_media_title_with_extensions(raw, &[])
}

/// Parses a media filename or player window title into structured anime metadata,
/// stripping built-in video extensions as well as any user-configured `extra_extensions`.
pub fn parse_media_title_with_extensions(raw: &str, extra_extensions: &[String]) -> ParsedMedia {
    let mut s = strip_player_suffix(raw.trim());

    // Handle Windows paths shown in player window titles (preserve '/' for titles like Fate/stay night).
    if let Some(idx) = s.rfind('\\') {
        s = &s[idx + 1..];
    }

    s = strip_video_extension(s.trim(), extra_extensions).trim();

    let (release_group, rest) = extract_leading_release_group(s);
    let mut is_special = contains_special_marker(rest);

    let without_brackets = strip_brackets(rest);
    let mut cleaned = normalize_separators(&without_brackets);
    cleaned = strip_noise_tokens(&cleaned);

    let (title, episode, season, frac_special) = extract_season_and_episode(&cleaned);
    if frac_special {
        is_special = true;
    }

    ParsedMedia {
        title,
        episode,
        season,
        release_group,
        is_special,
    }
}

fn strip_player_suffix(input: &str) -> &str {
    let mut current = input.trim_end();
    loop {
        let lower = current.to_ascii_lowercase();
        let mut stripped = false;
        for suffix in PLAYER_SUFFIXES {
            if lower.ends_with(suffix) {
                current = current[..current.len() - suffix.len()].trim_end();
                stripped = true;
                break;
            }
        }
        if !stripped {
            break;
        }
    }
    current
}

fn strip_video_extension<'a>(input: &'a str, extra_extensions: &[String]) -> &'a str {
    let lower = input.to_ascii_lowercase();
    let mut best_len = 0usize;

    for ext in VIDEO_EXTENSIONS {
        if lower.ends_with(ext) && ext.len() > best_len {
            best_len = ext.len();
        }
    }

    for raw_ext in extra_extensions {
        let trimmed = raw_ext.trim().trim_start_matches('.');
        if trimmed.is_empty() {
            continue;
        }
        let dot_ext = format!(".{}", trimmed.to_ascii_lowercase());
        if lower.ends_with(&dot_ext) && dot_ext.len() > best_len {
            best_len = dot_ext.len();
        }
    }

    if best_len > 0 {
        &input[..input.len() - best_len]
    } else {
        input
    }
}

fn extract_leading_release_group(input: &str) -> (Option<String>, &str) {
    let trimmed = input.trim_start();
    if let Some(after_open) = trimmed.strip_prefix('[') {
        if let Some(close_idx) = after_open.find(']') {
            let group = after_open[..close_idx].trim();
            let rest = after_open[close_idx + 1..].trim_start();
            if !group.is_empty() && !is_noise_token(group) {
                return (Some(group.to_string()), rest);
            }
        }
    }
    (None, trimmed)
}

fn contains_special_marker(input: &str) -> bool {
    let lower = input.to_ascii_lowercase();
    for token in lower.split(|c: char| !c.is_ascii_alphanumeric()) {
        if token.is_empty() {
            continue;
        }
        if matches!(token, "ova" | "oad" | "special" | "specials" | "ncop" | "nced") {
            return true;
        }
        if let Some(digits) = token
            .strip_prefix("sp")
            .or_else(|| token.strip_prefix("ova"))
            .or_else(|| token.strip_prefix("oad"))
        {
            if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}

fn strip_brackets(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut square_depth = 0usize;
    let mut paren_depth = 0usize;

    for ch in input.chars() {
        match ch {
            '[' => {
                square_depth += 1;
                out.push(' ');
            }
            ']' => {
                square_depth = square_depth.saturating_sub(1);
                out.push(' ');
            }
            '(' => {
                paren_depth += 1;
                out.push(' ');
            }
            ')' => {
                paren_depth = paren_depth.saturating_sub(1);
                out.push(' ');
            }
            _ if square_depth == 0 && paren_depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out
}

fn normalize_separators(input: &str) -> String {
    let mut s = input.replace('_', " ");
    let trimmed = s.trim();
    if !trimmed.contains(' ') && trimmed.matches('.').count() >= 2 {
        s = trimmed.replace('.', " ");
    } else {
        s = trimmed.to_string();
    }
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_noise_token(token: &str) -> bool {
    let lower = token.trim_matches(|c: char| c == '-' || c == '.').to_ascii_lowercase();
    NOISE_TOKENS.contains(&lower.as_str())
}

fn strip_noise_tokens(input: &str) -> String {
    input
        .split_whitespace()
        .filter(|tok| !is_noise_token(tok))
        .collect::<Vec<_>>()
        .join(" ")
}

fn extract_season_and_episode(input: &str) -> (String, Option<u32>, Option<u32>, bool) {
    // 1. Check for SxxExx pattern (e.g., S04E12, S02E03v2)
    if let Some((idx, season, ep)) = find_sxxexx(input) {
        let title = clean_title_prefix(&input[..idx]);
        return (title, Some(ep), Some(season), false);
    }

    // 2. Check for "Episode NN" / "Ep NN" / "Ep. NN" / "EpNN"
    if let Some((idx, ep)) = find_episode_keyword(input) {
        let title = clean_title_prefix(&input[..idx]);
        return (title, Some(ep), None, false);
    }

    // 3. Check for special markers after " - " (e.g. " - SP01", " - OVA", " - 14.5")
    if let Some((idx, ep)) = find_special_or_fractional_dash(input) {
        let title = clean_title_prefix(&input[..idx]);
        return (title, ep, None, true);
    }

    // 4. Check for trailing " - NN" / " - NNv2" / " - NN END" / " - NN - Subtitle"
    if let Some((idx, ep)) = find_dash_episode(input) {
        let title = clean_title_prefix(&input[..idx]);
        return (title, Some(ep), None, false);
    }

    (clean_title_prefix(input), None, None, false)
}

fn find_sxxexx(input: &str) -> Option<(usize, u32, u32)> {
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let at_boundary = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if at_boundary && (bytes[i] == b's' || bytes[i] == b'S') {
            let mut j = i + 1;
            let s_start = j;
            while j < bytes.len() && bytes[j].is_ascii_digit() && j - s_start < 2 {
                j += 1;
            }
            if j > s_start && j < bytes.len() && (bytes[j] == b'e' || bytes[j] == b'E') {
                let e_start = j + 1;
                let mut k = e_start;
                while k < bytes.len() && bytes[k].is_ascii_digit() && k - e_start < 4 {
                    k += 1;
                }
                if k > e_start {
                    let after_ep = skip_version_suffix(bytes, k);
                    if after_ep == bytes.len() || !bytes[after_ep].is_ascii_alphanumeric() {
                        if let (Ok(season), Ok(ep)) = (
                            input[s_start..j].parse::<u32>(),
                            input[e_start..k].parse::<u32>(),
                        ) {
                            return Some((i, season, ep));
                        }
                    }
                }
            }
        }
        i += 1;
    }
    None
}

fn find_episode_keyword(input: &str) -> Option<(usize, u32)> {
    let lower = input.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    for (i, ch) in lower.char_indices() {
        if ch != 'e' {
            continue;
        }
        let at_boundary = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if !at_boundary {
            continue;
        }
        let kw_len = if lower[i..].starts_with("episode") {
            Some(7)
        } else if lower[i..].starts_with("ep") {
            Some(2)
        } else {
            None
        };

        if let Some(len) = kw_len {
            let mut j = i + len;
            if j < bytes.len() && bytes[j] == b'.' {
                j += 1;
            }
            let had_sep = j > i + len
                || (j < bytes.len() && (bytes[j] == b' ' || bytes[j].is_ascii_digit()));
            while j < bytes.len() && bytes[j] == b' ' {
                j += 1;
            }
            if had_sep && j < bytes.len() && bytes[j].is_ascii_digit() {
                let num_start = j;
                while j < bytes.len() && bytes[j].is_ascii_digit() && j - num_start < 4 {
                    j += 1;
                }
                let after = skip_version_suffix(bytes, j);
                if after == bytes.len() || !bytes[after].is_ascii_alphanumeric() {
                    if let Ok(ep) = input[num_start..j].parse::<u32>() {
                        return Some((i, ep));
                    }
                }
            }
        }
    }
    None
}

fn find_special_or_fractional_dash(input: &str) -> Option<(usize, Option<u32>)> {
    let mut search_end = input.len();
    while let Some(idx) = input[..search_end].rfind(" - ") {
        let after = input[idx + 3..].trim();
        let first_tok = after.split_whitespace().next().unwrap_or("");
        let lower_tok = first_tok.to_ascii_lowercase();

        // Fractional episode like "14.5" or "06.5v2"
        if let Some((whole, frac)) = lower_tok.split_once('.') {
            if !whole.is_empty()
                && whole.chars().all(|c| c.is_ascii_digit())
                && !frac.is_empty()
                && frac
                    .trim_end_matches(|c: char| c == 'v' || c.is_ascii_digit())
                    .is_empty()
            {
                let ep = whole.parse::<u32>().ok();
                return Some((idx, ep));
            }
        }

        if matches!(lower_tok.as_str(), "ova" | "oad" | "special" | "ncop" | "nced") {
            let second_ep = after
                .split_whitespace()
                .nth(1)
                .and_then(parse_episode_token);
            return Some((idx, second_ep));
        }

        if let Some(digits) = lower_tok
            .strip_prefix("sp")
            .or_else(|| lower_tok.strip_prefix("ova"))
            .or_else(|| lower_tok.strip_prefix("oad"))
        {
            if let Some(ep) = parse_episode_token(digits) {
                return Some((idx, Some(ep)));
            }
        }

        search_end = idx;
    }
    None
}

fn find_dash_episode(input: &str) -> Option<(usize, u32)> {
    let mut search_end = input.len();
    while let Some(idx) = input[..search_end].rfind(" - ") {
        let after = input[idx + 3..].trim();
        let mut parts = after.split_whitespace();
        if let Some(first) = parts.next() {
            if let Some(ep) = parse_episode_token(first) {
                let next_ok = match parts.next() {
                    None => true,
                    Some(tok) => {
                        let lower = tok.to_ascii_lowercase();
                        matches!(lower.as_str(), "-" | "end" | "fin" | "final")
                    }
                };
                if next_ok {
                    return Some((idx, ep));
                }
            }
        }
        search_end = idx;
    }
    None
}

pub(crate) fn parse_episode_token(token: &str) -> Option<u32> {
    let bytes = token.as_bytes();
    let mut end = 0;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    if end == 0 || end > 4 {
        return None;
    }
    let rest = &token[end..];
    if !rest.is_empty() {
        let rest_bytes = rest.as_bytes();
        if !((rest_bytes[0] == b'v' || rest_bytes[0] == b'V')
            && rest_bytes.len() > 1
            && rest_bytes[1..].iter().all(|b| b.is_ascii_digit()))
        {
            return None;
        }
    }
    token[..end].parse::<u32>().ok()
}

fn skip_version_suffix(bytes: &[u8], idx: usize) -> usize {
    if idx < bytes.len() && (bytes[idx] == b'v' || bytes[idx] == b'V') {
        let mut j = idx + 1;
        while j < bytes.len() && bytes[j].is_ascii_digit() {
            j += 1;
        }
        if j > idx + 1 {
            return j;
        }
    }
    idx
}

fn clean_title_prefix(raw: &str) -> String {
    let mut s = raw.trim();
    loop {
        let prev = s;
        s = s.trim_end_matches(|c: char| c.is_whitespace() || c == '-');
        if s == prev {
            break;
        }
    }
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fansub_and_strips_player_suffixes() {
        let p = parse_media_title(
            "[SubsPlease] Sousou no Frieren - 06 (1080p) [9A3F1C].mkv - MPC-HC",
        );
        assert_eq!(p.title, "Sousou no Frieren");
        assert_eq!(p.episode, Some(6));
        assert_eq!(p.season, None);
        assert_eq!(p.release_group.as_deref(), Some("SubsPlease"));
        assert!(!p.is_special);
    }

    #[test]
    fn preserves_numbers_inside_anime_titles() {
        let p1 = parse_media_title("[SubsPlease] 86 - 05 (1080p) [ABCD1234].mkv");
        assert_eq!(p1.title, "86");
        assert_eq!(p1.episode, Some(5));
        assert_eq!(p1.release_group.as_deref(), Some("SubsPlease"));

        let p2 = parse_media_title(
            "[Judas] Mob Psycho 100 II - 03 [1080p][HEVC].mkv - VLC media player",
        );
        assert_eq!(p2.title, "Mob Psycho 100 II");
        assert_eq!(p2.episode, Some(3));
        assert_eq!(p2.release_group.as_deref(), Some("Judas"));

        let p3 = parse_media_title("[Erai-raws] Steins;Gate 0 - 12 [1080p].mp4 - mpv");
        assert_eq!(p3.title, "Steins;Gate 0");
        assert_eq!(p3.episode, Some(12));
    }

    #[test]
    fn parses_season_episode_and_versions() {
        let p1 = parse_media_title("Attack on Titan S04E12 1080p x265 10bit.mkv - PotPlayer");
        assert_eq!(p1.title, "Attack on Titan");
        assert_eq!(p1.season, Some(4));
        assert_eq!(p1.episode, Some(12));
        assert_eq!(p1.release_group, None);

        let p2 = parse_media_title(
            "[SubsPlease] Jujutsu Kaisen - 24v2 (720p) [12345678].mkv - Media Player Classic",
        );
        assert_eq!(p2.title, "Jujutsu Kaisen");
        assert_eq!(p2.episode, Some(24));

        let p3 = parse_media_title("Solo.Leveling.S02E03v2.2160p.WEB-DL.x264.mkv");
        assert_eq!(p3.title, "Solo Leveling");
        assert_eq!(p3.season, Some(2));
        assert_eq!(p3.episode, Some(3));
    }

    #[test]
    fn parses_ep_and_episode_keywords_and_preserves_slashes() {
        let p1 = parse_media_title("Fate/stay night Unlimited Blade Works Ep 09 [1080p].avi");
        assert_eq!(p1.title, "Fate/stay night Unlimited Blade Works");
        assert_eq!(p1.episode, Some(9));

        let p2 = parse_media_title("Spy x Family Episode 14.webm");
        assert_eq!(p2.title, "Spy x Family");
        assert_eq!(p2.episode, Some(14));
    }

    #[test]
    fn detects_specials_and_ovas() {
        let p1 = parse_media_title("[SubsPlease] Kaguya-sama - SP01 (1080p).mkv");
        assert_eq!(p1.title, "Kaguya-sama");
        assert_eq!(p1.episode, Some(1));
        assert!(p1.is_special);

        let p2 = parse_media_title("[Judas] Violet Evergarden - OVA [1080p].mov");
        assert_eq!(p2.title, "Violet Evergarden");
        assert!(p2.is_special);

        let p3 = parse_media_title("[SubsPlease] Re Zero - 14.5 (1080p).mkv");
        assert_eq!(p3.title, "Re Zero");
        assert!(p3.is_special);
    }

    #[test]
    fn ignores_title_without_episode_marker() {
        let p = parse_media_title("Mob Psycho 100.mkv");
        assert_eq!(p.title, "Mob Psycho 100");
        assert_eq!(p.episode, None);
    }

    #[test]
    fn strips_windows_media_player_suffixes() {
        let p1 = parse_media_title("[SubsPlease] Sousou no Frieren - 06 (1080p).mkv - Media Player");
        assert_eq!(p1.title, "Sousou no Frieren");
        assert_eq!(p1.episode, Some(6));
        assert_eq!(p1.release_group.as_deref(), Some("SubsPlease"));

        let p2 = parse_media_title(
            "[SubsPlease] Sousou no Frieren - 06 (1080p).mkv - Windows Media Player",
        );
        assert_eq!(p2.title, "Sousou no Frieren");
        assert_eq!(p2.episode, Some(6));
        assert_eq!(p2.release_group.as_deref(), Some("SubsPlease"));
    }

    #[test]
    fn strips_custom_configured_video_extensions() {
        let custom_exts = vec![".m4v".to_string(), "ts".to_string()];

        let p1 = parse_media_title_with_extensions("Show - 06.m4v", &custom_exts);
        assert_eq!(p1.title, "Show");
        assert_eq!(p1.episode, Some(6));

        let p2 = parse_media_title_with_extensions(
            "[SubsPlease] Sousou no Frieren - 11 (1080p).TS - MPC-HC",
            &custom_exts,
        );
        assert_eq!(p2.title, "Sousou no Frieren");
        assert_eq!(p2.episode, Some(11));

        let p3 = parse_media_title_with_extensions("06.ts", &custom_exts);
        assert_eq!(p3.title, "06");
        assert_eq!(p3.episode, None);
    }
}
