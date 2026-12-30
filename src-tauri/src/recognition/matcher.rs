use std::collections::{HashMap, HashSet};

use crate::models::{AnimeEntry, AnimeOverride, ServiceKind};
use crate::recognition::parser::ParsedMedia;
use crate::recognition::relations::{RelationTable, RelationTarget};

const FUZZY_THRESHOLD: f32 = 0.72;

#[derive(Debug, Clone, PartialEq)]
pub struct MatchResult {
    pub anime_id: i64,
    pub episode: u32,
    pub confidence: f32,
}

/// Applies a signed episode offset (e.g. `-12` mapping absolute Ep 13 -> Season 2 Ep 1).
/// Returns `None` if the resulting episode would be less than `1`.
pub fn apply_episode_offset(raw_ep: u32, offset: i32) -> Option<u32> {
    let adjusted = i64::from(raw_ep) + i64::from(offset);
    if adjusted >= 1 && adjusted <= i64::from(u32::MAX) {
        Some(adjusted as u32)
    } else {
        None
    }
}

/// Matches parsed media metadata against the user's anime library, respecting
/// custom alias overrides and `anime-relations` sequel episode redirects.
pub fn match_media(
    parsed: &ParsedMedia,
    entries: &[AnimeEntry],
    overrides: &HashMap<i64, AnimeOverride>,
    relations: &RelationTable,
) -> Option<MatchResult> {
    let base_norm = normalize_title(&parsed.title);
    if base_norm.is_empty() || entries.is_empty() {
        return None;
    }

    let season_queries = build_season_queries(&base_norm, parsed.season);
    let best_match = match_season_then_base(&season_queries, &base_norm, entries, overrides);

    let (entry_idx, confidence) = best_match?;
    let matched_entry = &entries[entry_idx];

    let raw_ep = match parsed.episode {
        Some(ep) => ep,
        None => {
            if matched_entry.episodes_total == Some(1) {
                1
            } else {
                return None;
            }
        }
    };

    if let Some(ov) = overrides.get(&matched_entry.id) {
        if ov.episode_offset != 0 {
            let adjusted = apply_episode_offset(raw_ep, ov.episode_offset)?;
            return Some(MatchResult {
                anime_id: matched_entry.id,
                episode: adjusted,
                confidence,
            });
        }
    }

    if let Some(target) = relations.resolve_for_entry(
        matched_entry.service,
        &matched_entry.service_id,
        matched_entry.mal_id,
        raw_ep,
    ) {
        if let Some(target_entry) = find_target_entry(entries, &target) {
            return Some(MatchResult {
                anime_id: target_entry.id,
                episode: target.episode,
                confidence,
            });
        }
    }

    Some(MatchResult {
        anime_id: matched_entry.id,
        episode: raw_ep,
        confidence,
    })
}

fn build_season_queries(base_norm: &str, season: Option<u32>) -> Vec<String> {
    let mut queries = Vec::new();
    if let Some(s) = season.filter(|&s| s >= 2) {
        queries.push(format!("{base_norm} season {s}"));
        if let Some(ord) = ordinal_suffix(s) {
            queries.push(format!("{base_norm} {s}{ord} season"));
        }
        if let Some(roman) = to_roman(s) {
            queries.push(format!("{base_norm} {roman}"));
        }
        queries.push(format!("{base_norm} {s}"));
    }
    queries
}

fn match_season_then_base(
    season_queries: &[String],
    base_norm: &str,
    entries: &[AnimeEntry],
    overrides: &HashMap<i64, AnimeOverride>,
) -> Option<(usize, f32)> {
    if !season_queries.is_empty() {
        for q in season_queries {
            if let Some(hit) = match_exact(q, entries, overrides) {
                return Some(hit);
            }
        }
        let mut best_fuzzy: Option<(usize, f32)> = None;
        for q in season_queries {
            if let Some((idx, score)) = match_fuzzy(q, entries, overrides) {
                if best_fuzzy.is_none_or(|(_, best)| score > best) {
                    best_fuzzy = Some((idx, score));
                }
            }
        }
        if best_fuzzy.is_some() {
            return best_fuzzy;
        }
    }

    match_exact(base_norm, entries, overrides)
        .or_else(|| match_fuzzy(base_norm, entries, overrides))
}

fn match_exact(
    query: &str,
    entries: &[AnimeEntry],
    overrides: &HashMap<i64, AnimeOverride>,
) -> Option<(usize, f32)> {
    // Tier 1: Exact/normalized match against custom_aliases
    for (idx, entry) in entries.iter().enumerate() {
        if let Some(ov) = overrides.get(&entry.id) {
            if ov.custom_aliases.iter().any(|a| normalize_title(a) == query) {
                return Some((idx, 1.0));
            }
        }
    }

    // Tier 2: Exact/normalized match against title, title_english, title_native, synonyms
    for (idx, entry) in entries.iter().enumerate() {
        if entry_titles(entry).any(|t| normalize_title(t) == query) {
            return Some((idx, 0.95));
        }
    }

    None
}

fn match_fuzzy(
    query: &str,
    entries: &[AnimeEntry],
    overrides: &HashMap<i64, AnimeOverride>,
) -> Option<(usize, f32)> {
    // Tier 3: Combined token-Jaccard + normalized Levenshtein above 0.72 threshold.
    let query_tokens: HashSet<&str> = query.split_whitespace().collect();
    if query_tokens.is_empty() {
        return None;
    }
    let query_chars: Vec<char> = query.chars().collect();
    let mut best: Option<(usize, f32)> = None;
    for (idx, entry) in entries.iter().enumerate() {
        let mut candidates: Vec<&str> = entry_titles(entry).collect();
        if let Some(ov) = overrides.get(&entry.id) {
            for alias in &ov.custom_aliases {
                candidates.push(alias.as_str());
            }
        }

        for cand in candidates {
            let cand_norm = normalize_title(cand);
            if cand_norm.is_empty() {
                continue;
            }
            let min_score = best.map_or(FUZZY_THRESHOLD, |(_, s)| s);
            let score = combined_similarity_bounded(
                query,
                &query_tokens,
                &query_chars,
                &cand_norm,
                min_score,
            );
            if score >= FUZZY_THRESHOLD && best.is_none_or(|(_, best_score)| score > best_score) {
                best = Some((idx, score));
            }
        }
    }

    best
}

fn entry_titles(entry: &AnimeEntry) -> impl Iterator<Item = &str> {
    std::iter::once(entry.title.as_str())
        .chain(entry.title_english.as_deref())
        .chain(entry.title_native.as_deref())
        .chain(entry.synonyms.iter().map(String::as_str))
}

fn find_target_entry<'a>(
    entries: &'a [AnimeEntry],
    target: &RelationTarget,
) -> Option<&'a AnimeEntry> {
    // Prefer matching the entry's own service ID directly
    for entry in entries {
        let sid = entry.service_id.parse::<i64>().ok();
        let matches_service = match entry.service {
            ServiceKind::MyAnimeList => target.mal_id.is_some() && target.mal_id == sid,
            ServiceKind::AniList => target.anilist_id.is_some() && target.anilist_id == sid,
            ServiceKind::Kitsu => target.kitsu_id.is_some() && target.kitsu_id == sid,
            ServiceKind::LocalOnly => false,
        };
        if matches_service {
            return Some(entry);
        }
    }

    // Fallback to cross-referenced mal_id
    if let Some(target_mal) = target.mal_id {
        if let Some(entry) = entries.iter().find(|e| e.mal_id == Some(target_mal)) {
            return Some(entry);
        }
    }

    None
}

pub fn normalize_title(input: &str) -> String {
    let mut cleaned = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '×' => cleaned.push('x'),
            '\'' | '’' | '`' => {}
            _ if ch.is_alphanumeric() => {
                for lc in ch.to_lowercase() {
                    cleaned.push(lc);
                }
            }
            _ => cleaned.push(' '),
        }
    }
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn combined_similarity_bounded(
    a: &str,
    tokens_a: &HashSet<&str>,
    a_chars: &[char],
    b: &str,
    min_threshold: f32,
) -> f32 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    if a == b {
        return 1.0;
    }

    let tokens_b: HashSet<&str> = b.split_whitespace().collect();
    let intersection = tokens_a.intersection(&tokens_b).count() as f32;
    let union = tokens_a.union(&tokens_b).count() as f32;
    let jaccard = if union > 0.0 {
        intersection / union
    } else {
        0.0
    };

    // Exact upper bound: lev_sim <= 1.0, so 0.5 * jaccard + 0.5 < min_threshold guarantees a miss.
    if 0.5 * jaccard + 0.5 < min_threshold {
        return 0.0;
    }

    let b_chars: Vec<char> = b.chars().collect();
    let len_a = a_chars.len();
    let len_b = b_chars.len();
    let max_len = len_a.max(len_b) as f32;
    if max_len <= 0.0 {
        return 0.0;
    }

    // Tighter upper bound: levenshtein >= |len_a - len_b|, so lev_sim <= min_len / max_len.
    let min_len = len_a.min(len_b) as f32;
    if 0.5 * jaccard + 0.5 * (min_len / max_len) < min_threshold {
        return 0.0;
    }

    let lev_sim = 1.0 - (levenshtein_chars(a_chars, &b_chars) as f32 / max_len);
    0.5 * jaccard + 0.5 * lev_sim
}

fn levenshtein_chars(a_chars: &[char], b_chars: &[char]) -> usize {
    let m = a_chars.len();
    let n = b_chars.len();

    let mut prev: Vec<usize> = (0..=n).collect();
    let mut curr = vec![0; n + 1];

    for i in 1..=m {
        curr[0] = i;
        for j in 1..=n {
            let cost = usize::from(a_chars[i - 1] != b_chars[j - 1]);
            curr[j] = (prev[j] + 1)
                .min(curr[j - 1] + 1)
                .min(prev[j - 1] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    prev[n]
}

fn to_roman(n: u32) -> Option<&'static str> {
    match n {
        2 => Some("ii"),
        3 => Some("iii"),
        4 => Some("iv"),
        5 => Some("v"),
        6 => Some("vi"),
        7 => Some("vii"),
        8 => Some("viii"),
        9 => Some("ix"),
        10 => Some("x"),
        _ => None,
    }
}

fn ordinal_suffix(n: u32) -> Option<&'static str> {
    match n {
        2 => Some("nd"),
        3 => Some("rd"),
        4..=10 => Some("th"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AnimeStatus, ServiceKind};
    use crate::recognition::parser::parse_media_title;

    fn make_entry(
        id: i64,
        service: ServiceKind,
        service_id: &str,
        mal_id: Option<i64>,
        title: &str,
    ) -> AnimeEntry {
        AnimeEntry {
            id,
            service,
            service_id: service_id.to_string(),
            mal_id,
            title: title.to_string(),
            title_english: None,
            title_native: None,
            synonyms: Vec::new(),
            status: AnimeStatus::Watching,
            episodes_watched: 0,
            episodes_total: Some(12),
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
            updated_at: 0,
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
    fn custom_alias_takes_precedence_and_applies_relation_offset() {
        let s1 = make_entry(10, ServiceKind::MyAnimeList, "41457", Some(41457), "86 Eighty-Six");
        let mut s2 = make_entry(
            11,
            ServiceKind::MyAnimeList,
            "48569",
            Some(48569),
            "86 Eighty-Six Part 2",
        );
        s2.synonyms = vec!["86".to_string()];

        let entries = vec![s1, s2];
        let mut overrides = HashMap::new();
        overrides.insert(
            10,
            AnimeOverride {
                anime_id: 10,
                assigned_folder: None,
                custom_aliases: vec!["86".to_string()],
                ..Default::default()
            },
        );
        let relations = RelationTable::bundled();
        let parsed = parse_media_title("[SubsPlease] 86 - 14.mkv");

        let m = match_media(&parsed, &entries, &overrides, &relations).expect("should match");
        assert_eq!(m.anime_id, 11);
        assert_eq!(m.episode, 3);
        assert_eq!(m.confidence, 1.0);
    }

    #[test]
    fn matches_english_native_synonyms_and_fuzzy() {
        let mut frieren = make_entry(
            1,
            ServiceKind::AniList,
            "154587",
            Some(52991),
            "Sousou no Frieren",
        );
        frieren.title_english = Some("Frieren: Beyond Journey's End".to_string());
        frieren.title_native = Some("葬送のフリーレン".to_string());
        frieren.synonyms = vec!["Frieren at the Funeral".to_string()];

        let entries = vec![frieren];
        let overrides = HashMap::new();
        let relations = RelationTable::bundled();

        // Exact normalized english title with slight punctuation difference
        let p_eng = parse_media_title("[SubsPlease] Frieren Beyond Journeys End - 06.mkv");
        let m_eng = match_media(&p_eng, &entries, &overrides, &relations).expect("english match");
        assert_eq!(m_eng.anime_id, 1);
        assert_eq!(m_eng.episode, 6);
        assert!(m_eng.confidence >= 0.9);

        // Native title match
        let p_nat = parse_media_title("葬送のフリーレン - 07.mkv");
        let m_nat = match_media(&p_nat, &entries, &overrides, &relations).expect("native match");
        assert_eq!(m_nat.anime_id, 1);
        assert_eq!(m_nat.episode, 7);

        // Fuzzy match above 0.72 threshold
        let p_fuzzy = parse_media_title("Sousou no Friren - 08.mkv");
        let m_fuzzy =
            match_media(&p_fuzzy, &entries, &overrides, &relations).expect("fuzzy match");
        assert_eq!(m_fuzzy.anime_id, 1);
        assert_eq!(m_fuzzy.episode, 8);
        assert!(m_fuzzy.confidence >= 0.72);

        // Unrelated title below threshold must not match
        let p_bad = parse_media_title("[SubsPlease] Cowboy Bebop - 01.mkv");
        assert!(match_media(&p_bad, &entries, &overrides, &relations).is_none());
    }

    #[test]
    fn redirects_anilist_entry_via_relations_and_keeps_base_if_sequel_absent() {
        let s1 = make_entry(20, ServiceKind::AniList, "116589", None, "86");
        let s2 = make_entry(21, ServiceKind::AniList, "131586", None, "86 Part 2");
        let relations = RelationTable::bundled();
        let overrides = HashMap::new();
        let parsed = parse_media_title("[SubsPlease] 86 - 14.mkv");

        // With S2 present, redirects to S2
        let m_redirect =
            match_media(&parsed, &[s1.clone(), s2], &overrides, &relations).expect("redirect");
        assert_eq!(m_redirect.anime_id, 21);
        assert_eq!(m_redirect.episode, 3);

        // Without S2 in library, keeps S1 with raw episode
        let m_keep = match_media(&parsed, &[s1], &overrides, &relations).expect("keep s1");
        assert_eq!(m_keep.anime_id, 20);
        assert_eq!(m_keep.episode, 14);
    }

    #[test]
    fn handles_sxxexx_season_matching() {
        let s1 = make_entry(30, ServiceKind::MyAnimeList, "52299", Some(52299), "Solo Leveling");
        let s2 = make_entry(
            31,
            ServiceKind::MyAnimeList,
            "58567",
            Some(58567),
            "Solo Leveling Season 2",
        );
        let entries = vec![s1, s2];
        let overrides = HashMap::new();
        let relations = RelationTable::bundled();

        let parsed = parse_media_title("Solo.Leveling.S02E03.1080p.WEB-DL.mkv");
        let m = match_media(&parsed, &entries, &overrides, &relations).expect("season 2 match");
        assert_eq!(m.anime_id, 31);
        assert_eq!(m.episode, 3);
    }
}
