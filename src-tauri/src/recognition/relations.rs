use std::collections::HashMap;

use crate::models::ServiceKind;

const BUNDLED_RELATIONS: &str = include_str!("../../assets/anime-relations.txt");

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelationTarget {
    pub mal_id: Option<i64>,
    pub anilist_id: Option<i64>,
    pub kitsu_id: Option<i64>,
    pub episode: u32,
}

#[derive(Debug, Clone, Copy, Default)]
struct ServiceIds {
    mal: Option<i64>,
    anilist: Option<i64>,
    kitsu: Option<i64>,
}

#[derive(Debug, Clone)]
struct RelationRule {
    src: ServiceIds,
    src_start: u32,
    src_end: Option<u32>,
    dst: ServiceIds,
    dst_start: u32,
    dst_end: Option<u32>,
}

#[derive(Debug, Clone, Default)]
pub struct RelationTable {
    rules: Vec<RelationRule>,
    mal_index: HashMap<i64, Vec<usize>>,
    anilist_index: HashMap<i64, Vec<usize>>,
    kitsu_index: HashMap<i64, Vec<usize>>,
}

impl RelationTable {
    /// Loads the bundled `anime-relations` rule table embedded at compile time.
    pub fn bundled() -> Self {
        Self::parse(BUNDLED_RELATIONS)
    }

    /// Parses rules in `erengy/anime-relations` format into an indexed lookup table.
    pub fn parse(src: &str) -> Self {
        let mut table = Self::default();

        for raw_line in src.lines() {
            let line = match raw_line.find('#') {
                Some(idx) => &raw_line[..idx],
                None => raw_line,
            }
            .trim();

            if line.is_empty() || line.starts_with("::") {
                continue;
            }
            let Some(rule_body) = line.strip_prefix("- ") else {
                continue;
            };
            if !rule_body.contains("->") {
                continue;
            }
            if let Some(rule) = parse_rule(rule_body) {
                let idx = table.rules.len();
                if let Some(id) = rule.src.mal {
                    table.mal_index.entry(id).or_default().push(idx);
                }
                if let Some(id) = rule.src.anilist {
                    table.anilist_index.entry(id).or_default().push(idx);
                }
                if let Some(id) = rule.src.kitsu {
                    table.kitsu_index.entry(id).or_default().push(idx);
                }
                table.rules.push(rule);
            }
        }

        table
    }

    /// Resolves a MAL ID + episode number to a redirected `(mal_id, episode)` if matched.
    pub fn resolve_mal_episode(&self, mal_id: i64, ep: u32) -> Option<(i64, u32)> {
        self.resolve_indexed(&self.mal_index, mal_id, ep)
            .and_then(|target| target.mal_id.map(|id| (id, target.episode)))
    }

    /// Resolves an AniList ID + episode number to a redirected `(anilist_id, episode)` if matched.
    pub fn resolve_anilist_episode(&self, anilist_id: i64, ep: u32) -> Option<(i64, u32)> {
        self.resolve_indexed(&self.anilist_index, anilist_id, ep)
            .and_then(|target| target.anilist_id.map(|id| (id, target.episode)))
    }

    /// Resolves a Kitsu ID + episode number to a redirected `(kitsu_id, episode)` if matched.
    pub fn resolve_kitsu_episode(&self, kitsu_id: i64, ep: u32) -> Option<(i64, u32)> {
        self.resolve_indexed(&self.kitsu_index, kitsu_id, ep)
            .and_then(|target| target.kitsu_id.map(|id| (id, target.episode)))
    }

    /// Resolves full multi-service target IDs and episode for an `AnimeEntry`.
    pub fn resolve_for_entry(
        &self,
        service: ServiceKind,
        service_id: &str,
        mal_id: Option<i64>,
        ep: u32,
    ) -> Option<RelationTarget> {
        let parsed_service_id = service_id.parse::<i64>().ok();
        let primary = match service {
            ServiceKind::MyAnimeList => parsed_service_id
                .or(mal_id)
                .and_then(|id| self.resolve_indexed(&self.mal_index, id, ep)),
            ServiceKind::AniList => parsed_service_id
                .and_then(|id| self.resolve_indexed(&self.anilist_index, id, ep)),
            ServiceKind::Kitsu => parsed_service_id
                .and_then(|id| self.resolve_indexed(&self.kitsu_index, id, ep)),
            ServiceKind::LocalOnly => None,
        };

        primary.or_else(|| {
            mal_id.and_then(|id| self.resolve_indexed(&self.mal_index, id, ep))
        })
    }

    fn resolve_indexed(
        &self,
        index: &HashMap<i64, Vec<usize>>,
        id: i64,
        ep: u32,
    ) -> Option<RelationTarget> {
        let candidates = index.get(&id)?;
        for &rule_idx in candidates {
            let rule = &self.rules[rule_idx];
            if let Some(mapped_ep) = map_rule_episode(rule, ep) {
                return Some(RelationTarget {
                    mal_id: rule.dst.mal,
                    anilist_id: rule.dst.anilist,
                    kitsu_id: rule.dst.kitsu,
                    episode: mapped_ep,
                });
            }
        }
        None
    }
}

fn map_rule_episode(rule: &RelationRule, ep: u32) -> Option<u32> {
    if ep < rule.src_start {
        return None;
    }
    if let Some(src_end) = rule.src_end {
        if ep > src_end {
            return None;
        }
    }

    if rule.dst_end == Some(rule.dst_start) {
        return Some(rule.dst_start);
    }

    let mapped = rule.dst_start + (ep - rule.src_start);
    if let Some(dst_end) = rule.dst_end {
        if mapped > dst_end {
            return None;
        }
    }
    Some(mapped)
}

fn parse_rule(rule_body: &str) -> Option<RelationRule> {
    let (lhs_raw, rhs_raw) = rule_body.split_once("->")?;
    let lhs = lhs_raw.trim();
    let rhs = rhs_raw.trim().trim_end_matches('!').trim();

    let (src_ids_str, src_range_str) = lhs.split_once(':')?;
    let src = parse_id_triple(src_ids_str, None)?;
    let (src_start, src_end) = parse_range(src_range_str, None)?;

    let (dst, (dst_start, dst_end)) = if let Some((dst_ids_str, dst_range_str)) = rhs.split_once(':')
    {
        let dst_ids = parse_id_triple(dst_ids_str, Some(src))?;
        let dst_range = parse_range(dst_range_str, Some((src_start, src_end)))?;
        (dst_ids, dst_range)
    } else {
        // Shorthand without destination IDs (e.g. `-> 1-12!`): inherits source IDs.
        let dst_range = parse_range(rhs, Some((src_start, src_end)))?;
        (src, dst_range)
    };

    Some(RelationRule {
        src,
        src_start,
        src_end,
        dst,
        dst_start,
        dst_end,
    })
}

fn parse_id_triple(raw: &str, src: Option<ServiceIds>) -> Option<ServiceIds> {
    let mut parts = raw.trim().split('|');
    let mal = parse_id_slot(parts.next()?, src.and_then(|s| s.mal))?;
    let anilist = parse_id_slot(parts.next()?, src.and_then(|s| s.anilist))?;
    let kitsu = parse_id_slot(parts.next()?, src.and_then(|s| s.kitsu))?;
    if parts.next().is_some() {
        return None;
    }
    Some(ServiceIds {
        mal,
        anilist,
        kitsu,
    })
}

fn parse_id_slot(raw: &str, inherited: Option<i64>) -> Option<Option<i64>> {
    match raw.trim() {
        "?" => Some(None),
        "~" => Some(inherited),
        num => num.parse::<i64>().ok().map(Some),
    }
}

fn parse_range(raw: &str, src_range: Option<(u32, Option<u32>)>) -> Option<(u32, Option<u32>)> {
    let trimmed = raw.trim();
    if trimmed == "~" {
        return src_range;
    }
    if let Some((start_raw, end_raw)) = trimmed.split_once('-') {
        let start = start_raw.trim().parse::<u32>().ok()?;
        let end = match end_raw.trim() {
            "?" => None,
            "~" => src_range.and_then(|(_, e)| e),
            num => Some(num.parse::<u32>().ok()?),
        };
        Some((start, end))
    } else {
        let ep = trimmed.parse::<u32>().ok()?;
        Some((ep, Some(ep)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirects_absolute_episode_to_season_2_mal_id() {
        let table = RelationTable::parse("- 41457|116589|43075:12-23 -> 48569|131586|44229:1-12");
        assert_eq!(table.resolve_mal_episode(41457, 14), Some((48569, 3)));
        assert_eq!(table.resolve_mal_episode(41457, 5), None);
    }

    #[test]
    fn resolves_anilist_and_kitsu_equivalents() {
        let table = RelationTable::parse("- 41457|116589|43075:12-23 -> 48569|131586|44229:1-12");
        assert_eq!(table.resolve_anilist_episode(116589, 12), Some((131586, 1)));
        assert_eq!(table.resolve_anilist_episode(116589, 23), Some((131586, 12)));
        assert_eq!(table.resolve_kitsu_episode(43075, 14), Some((44229, 3)));
    }

    #[test]
    fn supports_full_anime_relations_syntax() {
        let src = r#"
::meta
- version: 1.0.0

::rules
# Comment line
- 100|?|300:13-? -> 101|~|~:1-? # inline comment
- 200|2000|20000:13-24 -> 1-12!
- 300|3000|?:25-26 -> 301|3001|?:1-1
"#;
        let table = RelationTable::parse(src);

        // Open-ended range + ? unknown anilist + ~ inherit kitsu
        assert_eq!(table.resolve_mal_episode(100, 15), Some((101, 3)));
        assert_eq!(table.resolve_anilist_episode(999, 15), None);
        assert_eq!(table.resolve_kitsu_episode(300, 13), Some((300, 1)));

        // ! shorthand self-redirect
        assert_eq!(table.resolve_mal_episode(200, 14), Some((200, 2)));
        assert_eq!(table.resolve_anilist_episode(2000, 24), Some((2000, 12)));

        // Merged multi-part episode to 1-1
        assert_eq!(table.resolve_mal_episode(300, 25), Some((301, 1)));
        assert_eq!(table.resolve_mal_episode(300, 26), Some((301, 1)));
    }

    #[test]
    fn bundled_table_loads_major_series() {
        let table = RelationTable::bundled();
        assert_eq!(table.resolve_mal_episode(41457, 14), Some((48569, 3)));
        assert_eq!(table.resolve_mal_episode(50265, 15), Some((50602, 3)));
        assert_eq!(table.resolve_mal_episode(32182, 13), Some((37510, 1)));
    }
}
