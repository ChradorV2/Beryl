use std::collections::{HashMap, HashSet};

use crate::models::{CatalogAnime, CatalogManga, RecommendedAnime, RecommendedManga};

const TAG_WEIGHT: f64 = 3.0;
const GENRE_WEIGHT: f64 = 1.6;
const STUDIO_WEIGHT: f64 = 1.0;
const SYNOPSIS_WEIGHT: f64 = 0.85;
const MAX_SYNOPSIS_TERMS: usize = 20;
const MAX_REASONS: usize = 3;

/// Weighted thematic tag (e.g., AniList tag rank 0..=100).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WeightedTag {
    pub name: String,
    pub rank: u32,
}

/// Catalog entry enriched with weighted thematic tags for content-based similarity scoring.
#[derive(Debug, Clone)]
pub struct RichMediaProfile {
    pub catalog: CatalogAnime,
    pub tags: Vec<WeightedTag>,
}

/// Catalog manga entry enriched with weighted thematic tags for content-based similarity scoring.
#[derive(Debug, Clone)]
pub struct RichMangaProfile {
    pub catalog: CatalogManga,
    pub tags: Vec<WeightedTag>,
}

impl RichMangaProfile {
    fn to_media_profile(&self) -> RichMediaProfile {
        RichMediaProfile {
            catalog: CatalogAnime {
                service: self.catalog.service,
                service_id: self.catalog.service_id.clone(),
                mal_id: self.catalog.mal_id,
                title: self.catalog.title.clone(),
                title_english: self.catalog.title_english.clone(),
                synopsis: self.catalog.synopsis.clone(),
                episodes_total: self.catalog.chapters_total,
                score: self.catalog.score,
                genres: self.catalog.genres.clone(),
                studio: self.catalog.authors.first().cloned(),
                season: None,
                season_year: None,
                cover_url: self.catalog.cover_url.clone(),
                banner_url: None,
                airing_status: None,
                start_date: self.catalog.start_date.clone(),
                end_date: self.catalog.end_date.clone(),
                next_airing_episode: None,
                next_airing_at: None,
            },
            tags: self.tags.clone(),
        }
    }
}

pub fn recommend_manga_for_user(
    seeds: &[(RichMangaProfile, f64)],
    candidates: &[RichMangaProfile],
    excluded_mal_ids: &HashSet<i64>,
    excluded_service_ids: &HashSet<String>,
    limit: usize,
) -> Vec<RecommendedManga> {
    let media_seeds: Vec<(RichMediaProfile, f64)> = seeds
        .iter()
        .map(|(p, w)| (p.to_media_profile(), *w))
        .collect();
    let media_cands: Vec<RichMediaProfile> =
        candidates.iter().map(RichMangaProfile::to_media_profile).collect();
    let by_key: HashMap<String, &CatalogManga> = candidates
        .iter()
        .map(|c| {
            let key = c
                .catalog
                .mal_id
                .map(|id| format!("mal:{id}"))
                .unwrap_or_else(|| format!("svc:{}", c.catalog.service_id));
            (key, &c.catalog)
        })
        .collect();

    recommend_for_user(
        &media_seeds,
        &media_cands,
        excluded_mal_ids,
        excluded_service_ids,
        limit,
    )
    .into_iter()
    .filter_map(|rec| {
        let key = rec
            .anime
            .mal_id
            .map(|id| format!("mal:{id}"))
            .unwrap_or_else(|| format!("svc:{}", rec.anime.service_id));
        let manga = (*by_key.get(&key)?).clone();
        Some(RecommendedManga {
            manga,
            match_percent: rec.match_percent,
            reasons: rec.reasons,
        })
    })
    .collect()
}

pub fn recommend_similar_manga_to(
    target: &RichMangaProfile,
    candidates: &[RichMangaProfile],
    excluded_mal_ids: &HashSet<i64>,
    excluded_service_ids: &HashSet<String>,
    limit: usize,
) -> Vec<RecommendedManga> {
    let media_target = target.to_media_profile();
    let media_cands: Vec<RichMediaProfile> =
        candidates.iter().map(RichMangaProfile::to_media_profile).collect();
    let by_key: HashMap<String, &CatalogManga> = candidates
        .iter()
        .map(|c| {
            let key = c
                .catalog
                .mal_id
                .map(|id| format!("mal:{id}"))
                .unwrap_or_else(|| format!("svc:{}", c.catalog.service_id));
            (key, &c.catalog)
        })
        .collect();

    recommend_similar_to(
        &media_target,
        &media_cands,
        excluded_mal_ids,
        excluded_service_ids,
        limit,
    )
    .into_iter()
    .filter_map(|rec| {
        let key = rec
            .anime
            .mal_id
            .map(|id| format!("mal:{id}"))
            .unwrap_or_else(|| format!("svc:{}", rec.anime.service_id));
        let manga = (*by_key.get(&key)?).clone();
        Some(RecommendedManga {
            manga,
            match_percent: rec.match_percent,
            reasons: rec.reasons,
        })
    })
    .collect()
}

type FeatureVec = HashMap<String, f64>;

/// Computes personalized content-based recommendations against a user's weighted favorite seeds.
pub fn recommend_for_user(
    seeds: &[(RichMediaProfile, f64)],
    candidates: &[RichMediaProfile],
    excluded_mal_ids: &HashSet<i64>,
    excluded_service_ids: &HashSet<String>,
    limit: usize,
) -> Vec<RecommendedAnime> {
    if seeds.is_empty() || candidates.is_empty() || limit == 0 {
        return Vec::new();
    }

    let seed_profiles: Vec<&RichMediaProfile> = seeds.iter().map(|(p, _)| p).collect();
    let idf = build_idf(&seed_profiles, candidates);

    let mut label_map: HashMap<String, String> = HashMap::new();
    let mut user_vec: FeatureVec = HashMap::new();

    for (profile, weight) in seeds {
        let w = (*weight).max(0.5);
        let vec = normalize_vector(build_feature_vector(profile, &idf, &mut label_map));
        for (feat, val) in vec {
            *user_vec.entry(feat).or_insert(0.0) += val * w;
        }
    }
    let user_norm = normalize_vector(user_vec);
    if user_norm.is_empty() {
        return Vec::new();
    }

    score_candidates(
        &user_norm,
        candidates,
        &idf,
        &mut label_map,
        excluded_mal_ids,
        excluded_service_ids,
        limit,
    )
}

/// Computes content-based "Similar to X" recommendations against a single target anime profile.
pub fn recommend_similar_to(
    target: &RichMediaProfile,
    candidates: &[RichMediaProfile],
    excluded_mal_ids: &HashSet<i64>,
    excluded_service_ids: &HashSet<String>,
    limit: usize,
) -> Vec<RecommendedAnime> {
    if candidates.is_empty() || limit == 0 {
        return Vec::new();
    }

    let idf = build_idf(&[target], candidates);
    let mut label_map: HashMap<String, String> = HashMap::new();
    let target_norm = normalize_vector(build_feature_vector(target, &idf, &mut label_map));
    if target_norm.is_empty() {
        return Vec::new();
    }

    let mut ex_mal = excluded_mal_ids.clone();
    if let Some(id) = target.catalog.mal_id {
        ex_mal.insert(id);
    }
    let mut ex_svc = excluded_service_ids.clone();
    ex_svc.insert(target.catalog.service_id.clone());

    score_candidates(
        &target_norm,
        candidates,
        &idf,
        &mut label_map,
        &ex_mal,
        &ex_svc,
        limit,
    )
}

fn score_candidates(
    reference_norm: &FeatureVec,
    candidates: &[RichMediaProfile],
    idf: &HashMap<String, f64>,
    label_map: &mut HashMap<String, String>,
    excluded_mal_ids: &HashSet<i64>,
    excluded_service_ids: &HashSet<String>,
    limit: usize,
) -> Vec<RecommendedAnime> {
    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut scored: Vec<(f64, RecommendedAnime)> = Vec::new();

    for cand in candidates {
        if let Some(mal_id) = cand.catalog.mal_id {
            if excluded_mal_ids.contains(&mal_id) {
                continue;
            }
        }
        if excluded_service_ids.contains(&cand.catalog.service_id) {
            continue;
        }
        let dedup_key = cand
            .catalog
            .mal_id
            .map(|id| format!("mal:{id}"))
            .unwrap_or_else(|| format!("svc:{}", cand.catalog.service_id));
        if !seen_keys.insert(dedup_key) {
            continue;
        }

        let cand_norm = normalize_vector(build_feature_vector(cand, idf, label_map));
        if cand_norm.is_empty() {
            continue;
        }

        let mut dot = 0.0f64;
        let mut contributions: Vec<(&str, f64)> = Vec::new();
        for (feat, cand_val) in &cand_norm {
            if let Some(&ref_val) = reference_norm.get(feat) {
                let prod = ref_val * *cand_val;
                dot += prod;
                if prod > 0.002 {
                    contributions.push((feat.as_str(), prod));
                }
            }
        }

        if dot <= 0.01 {
            continue;
        }

        contributions.sort_by(|a, b| b.1.total_cmp(&a.1));
        let reasons = extract_top_reasons(&contributions, label_map);
        let match_percent = calibrate_match_percent(dot);

        scored.push((
            dot,
            RecommendedAnime {
                anime: cand.catalog.clone(),
                match_percent,
                reasons,
            },
        ));
    }

    scored.sort_by(|a, b| {
        b.0.total_cmp(&a.0).then_with(|| {
            let score_b = b.1.anime.score.unwrap_or(0.0);
            let score_a = a.1.anime.score.unwrap_or(0.0);
            score_b.total_cmp(&score_a)
        })
    });

    scored.into_iter().take(limit).map(|(_, rec)| rec).collect()
}

fn calibrate_match_percent(cosine: f64) -> u8 {
    // High-dimensional cosine similarity over tags + genres + TF-IDF typically sits in 0.15..0.85.
    // Smooth power curve maps 0.15 -> ~60%, 0.45 -> ~82%, 0.70 -> ~93%, 0.90+ -> 98-99%.
    let clamped = cosine.clamp(0.0, 1.0);
    let pct = (clamped.powf(0.45) * 100.0).round() as i32;
    pct.clamp(1, 99) as u8
}

fn extract_top_reasons(
    contributions: &[(&str, f64)],
    label_map: &HashMap<String, String>,
) -> Vec<String> {
    let mut reasons = Vec::with_capacity(MAX_REASONS);
    let mut seen_lower: HashSet<String> = HashSet::new();

    // Prefer tags, genres, and studios first; fall back to synopsis keywords if fewer than 3.
    for pass in [0u8, 1u8] {
        for &(feat, _) in contributions {
            if reasons.len() >= MAX_REASONS {
                break;
            }
            let is_kw = feat.starts_with("kw:");
            if (pass == 0 && is_kw) || (pass == 1 && !is_kw) {
                continue;
            }
            let label = label_map
                .get(feat)
                .cloned()
                .unwrap_or_else(|| pretty_feature_label(feat));
            let key = label.to_ascii_lowercase();
            if seen_lower.insert(key) {
                reasons.push(label);
            }
        }
    }

    reasons
}

fn pretty_feature_label(feat: &str) -> String {
    let raw = feat.split_once(':').map(|(_, v)| v).unwrap_or(feat);
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

fn build_idf(seeds: &[&RichMediaProfile], candidates: &[RichMediaProfile]) -> HashMap<String, f64> {
    let mut df: HashMap<String, usize> = HashMap::new();
    let total_docs = (seeds.len() + candidates.len()).max(1) as f64;

    let mut count_doc = |synopsis: Option<&str>| {
        let Some(text) = synopsis else { return };
        let unique: HashSet<String> = tokenize_synopsis(text).into_iter().collect();
        for tok in unique {
            *df.entry(tok).or_insert(0) += 1;
        }
    };

    for s in seeds {
        count_doc(s.catalog.synopsis.as_deref());
    }
    for c in candidates {
        count_doc(c.catalog.synopsis.as_deref());
    }

    df.into_iter()
        .map(|(tok, count)| {
            let val = ((total_docs + 1.0) / (count as f64 + 1.0)).ln() + 1.0;
            (tok, val)
        })
        .collect()
}

fn build_feature_vector(
    profile: &RichMediaProfile,
    idf: &HashMap<String, f64>,
    label_map: &mut HashMap<String, String>,
) -> FeatureVec {
    let mut vec: FeatureVec = HashMap::new();

    for tag in &profile.tags {
        let trimmed = tag.name.trim();
        if trimmed.is_empty() {
            continue;
        }
        let weight = (tag.rank.clamp(10, 100) as f64 / 100.0) * TAG_WEIGHT;
        let key = format!("tag:{}", trimmed.to_ascii_lowercase());
        label_map.entry(key.clone()).or_insert_with(|| trimmed.to_string());
        *vec.entry(key).or_insert(0.0) += weight;
    }

    for genre in &profile.catalog.genres {
        let trimmed = genre.trim();
        if trimmed.is_empty() {
            continue;
        }
        let key = format!("genre:{}", trimmed.to_ascii_lowercase());
        label_map.entry(key.clone()).or_insert_with(|| trimmed.to_string());
        *vec.entry(key).or_insert(0.0) += GENRE_WEIGHT;
    }

    if let Some(studio) = profile.catalog.studio.as_deref().map(str::trim).filter(|s| !s.is_empty())
    {
        let key = format!("studio:{}", studio.to_ascii_lowercase());
        label_map.entry(key.clone()).or_insert_with(|| studio.to_string());
        *vec.entry(key).or_insert(0.0) += STUDIO_WEIGHT;
    }

    if let Some(synopsis) = profile.catalog.synopsis.as_deref() {
        let tokens = tokenize_synopsis(synopsis);
        if !tokens.is_empty() {
            let mut tf: HashMap<String, usize> = HashMap::new();
            for tok in tokens {
                *tf.entry(tok).or_insert(0) += 1;
            }
            let total = tf.values().sum::<usize>().max(1) as f64;
            let mut weighted_terms: Vec<(String, f64)> = tf
                .into_iter()
                .map(|(tok, count)| {
                    let score = (count as f64 / total) * idf.get(&tok).copied().unwrap_or(1.0);
                    (tok, score)
                })
                .collect();
            weighted_terms.sort_by(|a, b| b.1.total_cmp(&a.1));
            for (tok, tfidf) in weighted_terms.into_iter().take(MAX_SYNOPSIS_TERMS) {
                let key = format!("kw:{tok}");
                label_map
                    .entry(key.clone())
                    .or_insert_with(|| pretty_feature_label(&tok));
                *vec.entry(key).or_insert(0.0) += tfidf * SYNOPSIS_WEIGHT;
            }
        }
    }

    vec
}

fn normalize_vector(mut vec: FeatureVec) -> FeatureVec {
    let norm = vec.values().map(|v| v * v).sum::<f64>().sqrt();
    if norm <= f64::EPSILON {
        return HashMap::new();
    }
    for v in vec.values_mut() {
        *v /= norm;
    }
    vec
}

fn tokenize_synopsis(raw: &str) -> Vec<String> {
    // Strip simple HTML tags before splitting into lowercase alpha tokens.
    let mut clean = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                clean.push(' ');
            }
            _ if !in_tag => clean.push(ch),
            _ => {}
        }
    }

    clean
        .split(|c: char| !c.is_ascii_alphabetic())
        .map(|w| w.to_ascii_lowercase())
        .filter(|w| w.len() >= 3 && !is_stopword(w))
        .collect()
}

fn is_stopword(word: &str) -> bool {
    matches!(
        word,
        "the"
            | "and"
            | "for"
            | "that"
            | "with"
            | "this"
            | "from"
            | "into"
            | "their"
            | "they"
            | "them"
            | "have"
            | "has"
            | "had"
            | "been"
            | "were"
            | "was"
            | "are"
            | "but"
            | "not"
            | "his"
            | "her"
            | "she"
            | "him"
            | "who"
            | "whom"
            | "whose"
            | "which"
            | "what"
            | "when"
            | "where"
            | "while"
            | "will"
            | "would"
            | "could"
            | "should"
            | "about"
            | "after"
            | "before"
            | "over"
            | "under"
            | "between"
            | "through"
            | "during"
            | "without"
            | "within"
            | "along"
            | "around"
            | "however"
            | "only"
            | "also"
            | "more"
            | "most"
            | "some"
            | "many"
            | "much"
            | "very"
            | "just"
            | "even"
            | "still"
            | "then"
            | "than"
            | "such"
            | "both"
            | "each"
            | "other"
            | "another"
            | "there"
            | "here"
            | "once"
            | "one"
            | "two"
            | "years"
            | "year"
            | "time"
            | "day"
            | "days"
            | "world"
            | "life"
            | "story"
            | "series"
            | "anime"
            | "source"
            | "written"
            | "mal"
            | "rewrite"
            | "new"
            | "old"
            | "begins"
            | "begin"
            | "finds"
            | "find"
            | "become"
            | "becomes"
            | "must"
            | "can"
            | "all"
            | "its"
            | "out"
            | "now"
            | "own"
            | "way"
            | "make"
            | "makes"
            | "takes"
            | "take"
            | "young"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ServiceKind;

    fn make_profile(
        mal_id: i64,
        title: &str,
        genres: &[&str],
        tags: &[(&str, u32)],
        studio: Option<&str>,
        synopsis: &str,
    ) -> RichMediaProfile {
        RichMediaProfile {
            catalog: CatalogAnime {
                service: ServiceKind::MyAnimeList,
                service_id: mal_id.to_string(),
                mal_id: Some(mal_id),
                title: title.to_string(),
                title_english: None,
                synopsis: Some(synopsis.to_string()),
                episodes_total: Some(12),
                score: Some(8.5),
                genres: genres.iter().map(|s| s.to_string()).collect(),
                studio: studio.map(ToString::to_string),
                season: Some("fall".into()),
                season_year: Some(2023),
                cover_url: None,
                banner_url: None,
                airing_status: None,
                start_date: None,
                end_date: None,
                next_airing_episode: None,
                next_airing_at: None,
            },
            tags: tags
                .iter()
                .map(|(name, rank)| WeightedTag {
                    name: (*name).to_string(),
                    rank: *rank,
                })
                .collect(),
        }
    }

    #[test]
    fn recommends_thematically_similar_anime_with_explainable_reasons_and_excludes_tracked() {
        let frieren = make_profile(
            52991,
            "Sousou no Frieren",
            &["Adventure", "Drama", "Fantasy"],
            &[("Travel", 96), ("Melancholy", 90), ("Magic", 88), ("Philosophy", 80)],
            Some("Madhouse"),
            "An immortal elf mage travels north reflecting on memory, grief, and magic.",
        );

        let violet = make_profile(
            33352,
            "Violet Evergarden",
            &["Drama", "Fantasy"],
            &[("Melancholy", 92), ("Travel", 78), ("Philosophy", 74)],
            Some("Kyoto Animation"),
            "A former soldier travels across the country writing letters and learning grief.",
        );

        let mushishi = make_profile(
            457,
            "Mushishi",
            &["Adventure", "Fantasy", "Mystery"],
            &[("Travel", 94), ("Philosophy", 90), ("Melancholy", 84)],
            Some("Artland"),
            "A wandering scholar travels remote villages investigating ethereal spirits.",
        );

        let battle_shonen = make_profile(
            9999,
            "Generic Tournament",
            &["Action", "Comedy"],
            &[("Martial Arts", 95), ("School", 90)],
            Some("Other"),
            "High school fighters compete in a loud martial arts tournament.",
        );

        let excluded_mal: HashSet<i64> = [52991, 33352].into_iter().collect();
        let excluded_svc: HashSet<String> = HashSet::new();

        let recs = recommend_for_user(
            &[(frieren, 4.0)],
            &[violet, mushishi, battle_shonen],
            &excluded_mal,
            &excluded_svc,
            5,
        );

        assert_eq!(recs.len(), 1, "tracked Violet should be excluded and unrelated tournament dropped");
        assert_eq!(recs[0].anime.title, "Mushishi");
        assert!(recs[0].match_percent >= 70);
        assert!(!recs[0].reasons.is_empty());
        assert!(recs[0].reasons.iter().any(|r| r == "Travel"));
    }

    #[test]
    fn recommend_similar_to_ranks_closest_match_first_and_excludes_self() {
        let target = make_profile(
            1,
            "Steins;Gate",
            &["Sci-Fi", "Thriller", "Drama"],
            &[("Time Manipulation", 98), ("Conspiracy", 88), ("Psychological", 82)],
            Some("White Fox"),
            "Eccentric scientists invent a microwave that sends text messages into the past.",
        );
        let close = make_profile(
            2,
            "Erased",
            &["Mystery", "Thriller", "Drama"],
            &[("Time Manipulation", 94), ("Psychological", 80)],
            Some("A-1 Pictures"),
            "A man travels back in time to prevent a childhood tragedy.",
        );
        let far = make_profile(
            3,
            "Slice of Bakery",
            &["Comedy", "Slice of Life"],
            &[("Food", 95), ("Cute Girls Doing Cute Things", 90)],
            Some("Doga Kobo"),
            "Friends bake bread together every morning.",
        );

        let recs = recommend_similar_to(
            &target,
            &[target.clone(), far, close],
            &HashSet::new(),
            &HashSet::new(),
            4,
        );

        assert_eq!(recs.len(), 1);
        assert_eq!(recs[0].anime.title, "Erased");
        assert!(recs[0].reasons.iter().any(|r| r == "Time Manipulation"));
    }
}
