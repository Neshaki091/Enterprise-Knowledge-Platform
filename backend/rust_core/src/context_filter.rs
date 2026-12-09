use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use regex::Regex;

pub const MIN_RRF_THRESHOLD: f64 = 0.005;
pub const RELATIVE_RRF_RATIO: f64 = 0.55;
pub const DEFAULT_MAX_CHUNKS: usize = 3;
pub const DEFAULT_MAX_CONTEXT_TOKENS: usize = 550;
pub const MIN_SENTENCE_CHARS: usize = 12;

static STOPWORDS: OnceLock<HashSet<&'static str>> = OnceLock::new();
static RE_NORM_CHARS: OnceLock<Regex> = OnceLock::new();
static RE_WS: OnceLock<Regex> = OnceLock::new();
static RE_MD_PREFIX: OnceLock<Regex> = OnceLock::new();
static RE_MD_INLINE: OnceLock<Regex> = OnceLock::new();
static RE_WORD_TOKEN: OnceLock<Regex> = OnceLock::new();

fn stopwords() -> &'static HashSet<&'static str> {
    STOPWORDS.get_or_init(|| {
        [
            "là", "của", "và", "có", "được", "trong", "về", "cho", "các", "những", "một",
            "không", "này", "đó", "khi", "nào", "gì", "sao", "với", "từ", "đến", "tại",
            "bởi", "theo", "bao", "nhiêu", "mấy", "hãy", "vui", "lòng", "biết", "the",
            "is", "are", "was", "were", "what", "how", "why", "when", "where", "in", "on",
            "at", "of", "to", "for", "and", "or", "a", "an", "by", "with",
        ]
        .into_iter()
        .collect()
    })
}

const QUANTITATIVE_HINTS: &[&str] = &[
    "bao nhiêu",
    "mấy",
    "số lượng",
    "tối đa",
    "tối thiểu",
    "bao lâu",
    "khi nào",
    "hạn",
    "ngày",
    "giờ",
    "tháng",
    "năm",
    "%",
    "phần trăm",
    "tiền",
    "mức",
    "chi phí",
    "giới hạn",
];

fn re_norm_chars() -> &'static Regex {
    RE_NORM_CHARS.get_or_init(|| Regex::new(r"[#*_`~>|]+").unwrap())
}

fn re_ws() -> &'static Regex {
    RE_WS.get_or_init(|| Regex::new(r"\s+").unwrap())
}

fn re_md_prefix() -> &'static Regex {
    RE_MD_PREFIX.get_or_init(|| Regex::new(r"^\s{0,3}(?:#{1,6}|[-*•]+)\s+").unwrap())
}

fn re_md_inline() -> &'static Regex {
    RE_MD_INLINE.get_or_init(|| Regex::new(r"\*{2,}|__|`+").unwrap())
}

fn re_word_token() -> &'static Regex {
    RE_WORD_TOKEN.get_or_init(|| Regex::new(r"[\p{L}\p{N}]+").unwrap())
}

pub fn estimate_tokens(text: &str) -> usize {
    if text.is_empty() {
        return 0;
    }
    let words = text.split_whitespace().count() as f64;
    let chars = text.chars().count() as f64;
    let est = ((words * 1.3 + chars / 4.0) / 2.0) as usize;
    est.max(1)
}

pub fn normalize_text(text: &str) -> String {
    let lower = text.to_lowercase();
    let cleaned = re_norm_chars().replace_all(&lower, " ");
    re_ws().replace_all(&cleaned, " ").trim().to_string()
}

pub fn clean_sentence_markdown(sentence: &str) -> String {
    let s1 = re_md_prefix().replace(sentence, "");
    let s2 = re_md_inline().replace_all(&s1, "");
    re_ws().replace_all(&s2, " ").trim().to_string()
}

/// Tách câu tương đương `re.split(r"(?<=[.!?])\s+|\n+", text)` không cần lookbehind.
pub fn split_sentences_and_lines(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    for line in text.split('\n') {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let bytes = line.as_bytes();
        let mut start = 0usize;
        let mut i = 0usize;
        while i < bytes.len() {
            let b = bytes[i];
            if matches!(b, b'.' | b'!' | b'?') && i + 1 < bytes.len() && bytes[i + 1].is_ascii_whitespace() {
                let seg = &line[start..=i];
                if !seg.trim().is_empty() {
                    out.push(seg.trim());
                }
                let mut next = i + 1;
                while next < bytes.len() && bytes[next].is_ascii_whitespace() {
                    next += 1;
                }
                start = next;
                i = next;
                continue;
            }
            // Nhảy theo ranh giới UTF-8 char
            let ch_len = line[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
            i += ch_len;
        }
        if start < line.len() {
            let tail = line[start..].trim();
            if !tail.is_empty() {
                out.push(tail);
            }
        }
    }
    out
}

fn extract_keywords_and_bigrams(query: &str) -> (HashSet<String>, HashSet<String>, bool) {
    let lower_q = query.to_lowercase();
    let is_quant = QUANTITATIVE_HINTS.iter().any(|h| lower_q.contains(h))
        || lower_q.chars().any(|c| c.is_ascii_digit());

    let raw_tokens: Vec<String> = re_word_token()
        .find_iter(&lower_q)
        .map(|m| m.as_str().to_string())
        .filter(|t| t.chars().count() >= 2 || t.chars().all(|c| c.is_ascii_digit()))
        .collect();

    let sw = stopwords();
    let mut content_tokens: HashSet<String> = raw_tokens
        .iter()
        .filter(|t| !sw.contains(t.as_str()))
        .cloned()
        .collect();
    if content_tokens.is_empty() {
        content_tokens = raw_tokens.iter().cloned().collect();
    }

    let mut bigrams = HashSet::new();
    for pair in raw_tokens.windows(2) {
        bigrams.insert(format!("{} {}", pair[0], pair[1]));
    }
    (content_tokens, bigrams, is_quant)
}

fn score_sentence(
    sentence: &str,
    query_words: &HashSet<String>,
    query_bigrams: &HashSet<String>,
    is_quant_query: bool,
    child_norm: &str,
    heading_norm: &str,
) -> (f64, bool) {
    let norm_s = normalize_text(sentence);
    let s_words: HashSet<&str> = re_word_token()
        .find_iter(&norm_s)
        .map(|m| m.as_str())
        .collect();

    let keyword_hits = query_words
        .iter()
        .filter(|w| s_words.contains(w.as_str()))
        .count();
    let bigram_hits = query_bigrams
        .iter()
        .filter(|bg| norm_s.contains(bg.as_str()))
        .count();
    let heading_hits = if heading_norm.is_empty() {
        0
    } else {
        let h_words: HashSet<&str> = re_word_token()
            .find_iter(heading_norm)
            .map(|m| m.as_str())
            .collect();
        query_words
            .iter()
            .filter(|w| h_words.contains(w.as_str()))
            .count()
    };

    let mut score = (keyword_hits as f64) + 2.0 * (bigram_hits as f64);
    if !child_norm.is_empty() && !norm_s.is_empty() && child_norm.contains(&norm_s) {
        score += 1.5;
    }
    if heading_hits > 0 {
        score += 0.5;
    }
    if is_quant_query && sentence.chars().any(|c| c.is_ascii_digit()) {
        score += 1.0;
    }

    let has_direct_match = if query_words.len() >= 3 {
        bigram_hits >= 1 || keyword_hits >= 2
    } else {
        keyword_hits > 0 || bigram_hits > 0
    };
    (score, has_direct_match)
}

pub fn truncate_to_token_budget(text: &str, max_tokens: usize) -> String {
    if max_tokens == 0 || text.is_empty() {
        return String::new();
    }
    if estimate_tokens(text) <= max_tokens {
        return text.to_string();
    }
    let words: Vec<&str> = text.split_whitespace().collect();
    let mut kept: Vec<&str> = Vec::new();
    for &w in &words {
        let mut candidate = kept.join(" ");
        if !candidate.is_empty() {
            candidate.push(' ');
        }
        candidate.push_str(w);
        if estimate_tokens(&candidate) > max_tokens {
            break;
        }
        kept.push(w);
    }
    if kept.is_empty() && !words.is_empty() {
        let char_cap = (max_tokens * 3).max(24);
        return words[0].chars().take(char_cap).collect();
    }
    let mut res = kept.join(" ");
    if kept.len() < words.len() {
        res.push_str("...");
    }
    res
}

pub fn compress_plain_text(query: &str, raw_text: &str, max_tokens: usize) -> String {
    let cleaned_raw = raw_text.trim();
    if cleaned_raw.is_empty() || estimate_tokens(cleaned_raw) <= max_tokens {
        return cleaned_raw.to_string();
    }
    if (cleaned_raw.starts_with('{') || cleaned_raw.starts_with('['))
        && cleaned_raw.chars().count() <= max_tokens * 4
    {
        return cleaned_raw.to_string();
    }

    let raw_sentences = split_sentences_and_lines(cleaned_raw);
    let mut seen: HashSet<String> = HashSet::new();
    let mut unique_sentences: Vec<String> = Vec::new();
    for s in raw_sentences {
        let c = clean_sentence_markdown(s);
        if c.is_empty() {
            continue;
        }
        let norm = normalize_text(&c);
        if norm.is_empty() || !seen.insert(norm) {
            continue;
        }
        unique_sentences.push(c);
    }

    if unique_sentences.is_empty() {
        return truncate_to_token_budget(cleaned_raw, max_tokens);
    }

    let (query_words, query_bigrams, is_quant_query) = extract_keywords_and_bigrams(query);
    let mut scored: Vec<(usize, String, f64)> = unique_sentences
        .iter()
        .enumerate()
        .map(|(idx, s)| {
            let (mut s_score, direct) = score_sentence(
                s,
                &query_words,
                &query_bigrams,
                is_quant_query,
                "",
                "",
            );
            if idx == 0 {
                s_score += 0.5;
            }
            if direct {
                s_score += 2.0;
            }
            (idx, s.clone(), s_score)
        })
        .collect();

    scored.sort_by(|a, b| {
        b.2.partial_cmp(&a.2)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });

    let mut picked: Vec<(usize, String)> = Vec::new();
    let mut remaining = max_tokens.max(60);
    for (idx, s, _) in scored {
        let tok = estimate_tokens(&s) + 2;
        if tok <= remaining {
            picked.push((idx, s));
            remaining -= tok;
        } else if picked.is_empty() {
            picked.push((idx, truncate_to_token_budget(&s, remaining)));
            break;
        }
    }

    picked.sort_by_key(|x| x.0);
    let mut compressed = picked
        .iter()
        .map(|x| x.1.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    if picked.len() < unique_sentences.len() {
        compressed.push_str("\n...[filtered]");
    }
    compressed
}

#[derive(Clone, Debug)]
pub struct FilterCandidate {
    pub child_chunk_id: String,
    pub document_title: String,
    pub heading: Option<String>,
    pub rrf_score: f64,
    pub parent_content: String,
    pub child_content: Option<String>,
}

pub struct FilterOutput {
    pub final_context: String,
    pub original_tokens: usize,
    pub compressed_tokens: usize,
    pub retained_chunks: usize,
    pub dropped_chunks: usize,
    pub retained_chunk_ids: Vec<String>,
}

pub fn filter_and_compress(
    query: &str,
    mut candidates: Vec<FilterCandidate>,
    max_chunks: usize,
    max_context_tokens: usize,
) -> FilterOutput {
    let total_input_candidates = candidates.len();
    if candidates.is_empty() {
        return FilterOutput {
            final_context: String::new(),
            original_tokens: 0,
            compressed_tokens: 0,
            retained_chunks: 0,
            dropped_chunks: 0,
            retained_chunk_ids: Vec::new(),
        };
    }

    let raw_original_tokens = candidates
        .iter()
        .map(|c| estimate_tokens(&c.parent_content))
        .sum::<usize>()
        .max(1);

    // Tầng 1: Dynamic Thresholding + Chunk Cap
    candidates.sort_by(|a, b| {
        b.rrf_score
            .partial_cmp(&a.rrf_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let top_score = candidates[0].rrf_score;
    let dynamic_floor = MIN_RRF_THRESHOLD.max(top_score * RELATIVE_RRF_RATIO);
    let cap = max_chunks.max(1);
    let mut t1: Vec<FilterCandidate> = candidates
        .iter()
        .filter(|c| c.rrf_score >= dynamic_floor)
        .take(cap)
        .cloned()
        .collect();
    if t1.is_empty() {
        t1.push(candidates[0].clone());
    }

    // Tầng 2: Structural Cleanup + Cross-chunk Deduplication
    let mut seen_sentences: Vec<String> = Vec::new();
    let mut seen_set: HashSet<String> = HashSet::new();
    let mut deduped: Vec<(FilterCandidate, Vec<String>)> = Vec::new();

    for c in t1 {
        let mut unique_sentences = Vec::new();
        for raw_sent in split_sentences_and_lines(&c.parent_content) {
            let cleaned = clean_sentence_markdown(raw_sent);
            if cleaned.is_empty() {
                continue;
            }
            let has_digit = cleaned.chars().any(|ch| ch.is_ascii_digit());
            let char_len = cleaned.chars().count();
            if char_len < MIN_SENTENCE_CHARS && !(has_digit && char_len >= 5) {
                continue;
            }
            let norm_key = normalize_text(&cleaned);
            if norm_key.is_empty() || seen_set.contains(&norm_key) {
                continue;
            }
            let norm_len = norm_key.chars().count();
            if seen_sentences
                .iter()
                .any(|existing| existing.chars().count() > norm_len + 12 && existing.contains(&norm_key))
            {
                continue;
            }
            seen_set.insert(norm_key.clone());
            seen_sentences.push(norm_key);
            unique_sentences.push(cleaned);
        }
        if !unique_sentences.is_empty() {
            deduped.push((c, unique_sentences));
        }
    }

    // Tầng 3: Query & Child-guided Sentence Compression + Hard Token Budget
    let (query_words, query_bigrams, is_quant_query) = extract_keywords_and_bigrams(query);
    let mut compressed_blocks: Vec<String> = Vec::new();
    let mut retained_chunk_ids: Vec<String> = Vec::new();
    let mut remaining_tokens = max_context_tokens.max(60);

    for (entry_idx, (c, sentences)) in deduped.into_iter().enumerate() {
        if remaining_tokens < 25 {
            break;
        }
        let child_norm = normalize_text(c.child_content.as_deref().unwrap_or(""));
        let heading_norm = normalize_text(c.heading.as_deref().unwrap_or(""));

        let scored: Vec<(usize, String, f64, bool)> = sentences
            .into_iter()
            .enumerate()
            .map(|(idx, s)| {
                let (sc, direct) = score_sentence(
                    &s,
                    &query_words,
                    &query_bigrams,
                    is_quant_query,
                    &child_norm,
                    &heading_norm,
                );
                (idx, s, sc, direct)
            })
            .collect();

        let mut query_matched: Vec<(usize, String, f64)> = scored
            .iter()
            .filter(|x| x.3)
            .map(|x| (x.0, x.1.clone(), x.2))
            .collect();

        let mut ranked: Vec<(usize, String, f64)> = if !query_matched.is_empty() {
            let top_chunk_score = query_matched
                .iter()
                .map(|x| x.2)
                .fold(f64::NEG_INFINITY, f64::max);
            if top_chunk_score >= 4.0 {
                let min_keep = 2.0_f64.max(top_chunk_score * 0.25);
                query_matched.retain(|x| x.2 >= min_keep);
            }
            query_matched.sort_by(|a, b| {
                b.2.partial_cmp(&a.2)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.0.cmp(&b.0))
            });
            query_matched
        } else {
            let mut fallback: Vec<(usize, String, f64)> =
                scored.into_iter().map(|x| (x.0, x.1, x.2)).collect();
            fallback.sort_by(|a, b| {
                b.2.partial_cmp(&a.2)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.0.cmp(&b.0))
            });
            fallback.truncate(2);
            fallback
        };

        let heading_part = match &c.heading {
            Some(h) if !h.is_empty() => format!(", Phân mục: {h}"),
            _ => String::new(),
        };
        let header = format!("[Nguồn: {}{}]", c.document_title, heading_part);
        let header_tokens = estimate_tokens(&header) + if compressed_blocks.is_empty() { 0 } else { 2 };
        let mut body_budget = remaining_tokens as isize - header_tokens as isize;
        if body_budget <= 10 {
            if entry_idx == 0 && !ranked.is_empty() {
                body_budget = (remaining_tokens as isize - 6).max(25);
            } else {
                break;
            }
        }
        let body_budget = body_budget as usize;

        let mut chosen_items: Vec<(usize, String)> = Vec::new();
        let mut used_body_tokens = 0usize;
        for (idx, s, _) in ranked.drain(..) {
            let s_tokens = estimate_tokens(&s);
            if used_body_tokens + s_tokens <= body_budget {
                chosen_items.push((idx, s));
                used_body_tokens += s_tokens;
            } else if entry_idx == 0 && chosen_items.is_empty() {
                let clipped = truncate_to_token_budget(&s, body_budget);
                if !clipped.is_empty() {
                    chosen_items.push((idx, clipped));
                }
                break;
            }
        }

        if chosen_items.is_empty() {
            continue;
        }
        chosen_items.sort_by_key(|x| x.0);
        let block_text = chosen_items
            .into_iter()
            .map(|x| x.1)
            .collect::<Vec<_>>()
            .join(" ");
        let block_formatted = format!("{header}\n{block_text}");
        let block_total_tokens =
            estimate_tokens(&block_formatted) + if compressed_blocks.is_empty() { 0 } else { 2 };

        compressed_blocks.push(block_formatted);
        retained_chunk_ids.push(c.child_chunk_id);
        remaining_tokens = remaining_tokens.saturating_sub(block_total_tokens);
    }

    let final_context = compressed_blocks.join("\n\n");
    let compressed_tokens = if final_context.is_empty() {
        0
    } else {
        estimate_tokens(&final_context)
    };
    let retained_chunks = compressed_blocks.len();
    let _unused: HashMap<&str, usize> = HashMap::new();
    let _ = _unused;

    FilterOutput {
        final_context,
        original_tokens: raw_original_tokens,
        compressed_tokens,
        retained_chunks,
        dropped_chunks: total_input_candidates.saturating_sub(retained_chunks),
        retained_chunk_ids,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compresses_plain_text_respecting_budget() {
        let query = "ngân sách tối đa 16K TPM";
        let raw = (0..40)
            .map(|i| format!("Dòng {i}: Giới hạn hệ thống là 16K TPM để tiết kiệm chi phí vận hành."))
            .collect::<Vec<_>>()
            .join("\n");
        let out = compress_plain_text(query, &raw, 120);
        assert!(estimate_tokens(&out) <= 130);
        assert!(out.contains("16K TPM"));
    }

    #[test]
    fn three_tier_filter_retains_relevant_vietnamese_sentences() {
        let candidates = vec![FilterCandidate {
            child_chunk_id: "c1".into(),
            document_title: "Chính sách nghỉ phép".into(),
            heading: Some("Điều 4".into()),
            rrf_score: 0.032,
            parent_content: "Nhân viên chính thức được hưởng 14 ngày phép năm.\nMỗi tháng tích lũy 1 ngày.\nThông tin trang trí không liên quan tới yêu cầu.".into(),
            child_content: Some("Nhân viên chính thức được hưởng 14 ngày phép năm.".into()),
        }];
        let res = filter_and_compress("Nhân viên chính thức có bao nhiêu ngày phép?", candidates, 3, 550);
        assert_eq!(res.retained_chunks, 1);
        assert!(res.final_context.contains("14 ngày phép"));
    }
}
