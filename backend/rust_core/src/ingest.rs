use std::collections::BTreeSet;
use std::io::Cursor;
use std::sync::OnceLock;

use calamine::{open_workbook_auto_from_rs, Data, Reader};
use quick_xml::events::Event;
use quick_xml::Reader as XmlReader;
use regex::Regex;
use sha2::{Digest, Sha256};
use zip::ZipArchive;

use crate::context_filter::estimate_tokens;

static RE_BLANK_LINES: OnceLock<Regex> = OnceLock::new();
static RE_INLINE_SPACES: OnceLock<Regex> = OnceLock::new();
static RE_HEADING_LINE: OnceLock<Regex> = OnceLock::new();
static RE_HEADING_TRIM: OnceLock<Regex> = OnceLock::new();

fn re_blank_lines() -> &'static Regex {
    RE_BLANK_LINES.get_or_init(|| Regex::new(r"\n{3,}").unwrap())
}

fn re_inline_spaces() -> &'static Regex {
    RE_INLINE_SPACES.get_or_init(|| Regex::new(r"[ \t]+").unwrap())
}

fn re_heading_line() -> &'static Regex {
    RE_HEADING_LINE
        .get_or_init(|| Regex::new(r"^(?:#{1,4}\s+|---\s*\[Trang\s+\d+\]\s*---|===\s*Bảng tính:)").unwrap())
}

fn split_sections(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut pos = 0usize;
    for line in text.split('\n') {
        let line_len = line.len();
        if pos > 0 && re_heading_line().is_match(line) {
            let slice = &text[start..pos.saturating_sub(1)];
            out.push(slice);
            start = pos;
        }
        pos += line_len + 1;
    }
    if start <= text.len() {
        out.push(&text[start..]);
    }
    out
}

fn re_heading_trim() -> &'static Regex {
    RE_HEADING_TRIM.get_or_init(|| Regex::new(r"^[#\-\=\s]+|[#\-\=\s]+$").unwrap())
}

pub fn calculate_sha256(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

pub fn clean_extracted_text(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let clean = text
        .replace('\0', "")
        .replace('\u{00a0}', " ")
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let clean = re_blank_lines().replace_all(&clean, "\n\n");
    let clean = re_inline_spaces().replace_all(&clean, " ");
    clean.trim().to_string()
}

pub fn parse_xlsx(data: &[u8]) -> Result<(String, Vec<String>), String> {
    let cursor = Cursor::new(data);
    let mut workbook = open_workbook_auto_from_rs(cursor)
        .map_err(|e| format!("Không thể đọc file Excel (.xlsx/.xls): {e}"))?;
    let sheets = workbook.sheet_names().to_vec();
    let mut rows_text: Vec<String> = Vec::new();

    for sheet_name in &sheets {
        rows_text.push(format!("=== Bảng tính: {sheet_name} ==="));
        if let Ok(range) = workbook.worksheet_range(sheet_name) {
            for row in range.rows() {
                let cells: Vec<String> = row
                    .iter()
                    .filter_map(|cell| match cell {
                        Data::Empty => None,
                        Data::String(s) => {
                            let t = s.trim();
                            if t.is_empty() { None } else { Some(t.to_string()) }
                        }
                        Data::Float(f) => {
                            if (f.fract()).abs() < f64::EPSILON && f.abs() < 1e15 {
                                Some(format!("{}", *f as i64))
                            } else {
                                Some(f.to_string())
                            }
                        }
                        Data::Int(i) => Some(i.to_string()),
                        Data::Bool(b) => Some(b.to_string()),
                        Data::DateTime(dt) => Some(dt.to_string()),
                        Data::DateTimeIso(s) | Data::DurationIso(s) => Some(s.clone()),
                        Data::Error(e) => Some(format!("{e:?}")),
                    })
                    .collect();
                if !cells.is_empty() {
                    rows_text.push(cells.join(" | "));
                }
            }
        }
    }

    Ok((clean_extracted_text(&rows_text.join("\n")), sheets))
}

pub fn parse_docx(data: &[u8]) -> Result<(String, usize, usize), String> {
    let cursor = Cursor::new(data);
    let mut archive = ZipArchive::new(cursor)
        .map_err(|e| format!("Không thể đọc file Word (.docx): {e}"))?;
    let file = archive
        .by_name("word/document.xml")
        .map_err(|e| format!("Thiếu word/document.xml trong file DOCX: {e}"))?;

    let mut xml_reader = XmlReader::from_reader(std::io::BufReader::new(file));
    xml_reader.config_mut().trim_text(false);

    let mut buf = Vec::with_capacity(4096);
    let mut paragraphs: Vec<String> = Vec::new();
    let mut table_rows: Vec<String> = Vec::new();
    let mut current_para = String::new();
    let mut current_cell = String::new();
    let mut current_row: Vec<String> = Vec::new();

    let mut in_text = false;
    let mut table_depth = 0usize;
    let mut total_tables = 0usize;

    loop {
        match xml_reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let local = e.name().local_name();
                match local.as_ref() {
                    b"tbl" => {
                        table_depth += 1;
                        total_tables += 1;
                    }
                    b"tr" if table_depth > 0 => current_row.clear(),
                    b"tc" if table_depth > 0 => current_cell.clear(),
                    b"p" if table_depth == 0 => current_para.clear(),
                    b"t" => in_text = true,
                    b"tab" => {
                        if table_depth > 0 {
                            current_cell.push(' ');
                        } else {
                            current_para.push(' ');
                        }
                    }
                    b"br" => {
                        if table_depth > 0 {
                            current_cell.push('\n');
                        } else {
                            current_para.push('\n');
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => match e.name().local_name().as_ref() {
                b"tab" => {
                    if table_depth > 0 {
                        current_cell.push(' ');
                    } else {
                        current_para.push(' ');
                    }
                }
                b"br" => {
                    if table_depth > 0 {
                        current_cell.push('\n');
                    } else {
                        current_para.push('\n');
                    }
                }
                _ => {}
            },
            Ok(Event::Text(ref e)) if in_text => {
                if let Ok(txt) = e.unescape() {
                    if table_depth > 0 {
                        current_cell.push_str(&txt);
                    } else {
                        current_para.push_str(&txt);
                    }
                }
            }
            Ok(Event::End(ref e)) => match e.name().local_name().as_ref() {
                b"t" => in_text = false,
                b"p" => {
                    if table_depth > 0 {
                        if !current_cell.is_empty() && !current_cell.ends_with(' ') {
                            current_cell.push(' ');
                        }
                    } else {
                        let t = current_para.trim();
                        if !t.is_empty() {
                            paragraphs.push(t.to_string());
                        }
                        current_para.clear();
                    }
                }
                b"tc" if table_depth > 0 => {
                    let t = current_cell.trim();
                    if !t.is_empty() {
                        current_row.push(t.to_string());
                    }
                    current_cell.clear();
                }
                b"tr" if table_depth > 0 => {
                    if !current_row.is_empty() {
                        table_rows.push(current_row.join(" | "));
                    }
                    current_row.clear();
                }
                b"tbl" => table_depth = table_depth.saturating_sub(1),
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Lỗi XML trong DOCX: {e}")),
            _ => {}
        }
        buf.clear();
    }

    paragraphs.extend(table_rows);
    let total_paragraphs = paragraphs.len();
    let full_text = clean_extracted_text(&paragraphs.join("\n\n"));
    Ok((full_text, total_paragraphs, total_tables))
}

pub fn parse_pdf(data: &[u8]) -> Result<(String, usize, bool), String> {
    let header_slice = &data[..data.len().min(1024)];
    if !header_slice.windows(4).any(|w| w == b"%PDF") {
        return Err("File PDF không hợp lệ: Thiếu chữ ký định dạng %PDF.".to_string());
    }

    let doc = lopdf::Document::load_mem(data)
        .map_err(|e| format!("Không thể đọc PDF bằng lopdf: {e}"))?;
    let is_encrypted = doc.is_encrypted();
    if is_encrypted {
        return Err("PDF được bảo vệ bằng mật khẩu hoặc mã hóa.".to_string());
    }

    let pages = doc.get_pages();
    let total_pages = pages.len();
    let page_numbers: BTreeSet<u32> = pages.keys().copied().collect();
    let mut pages_text: Vec<String> = Vec::new();

    for page_num in page_numbers {
        if let Ok(raw_page_text) = doc.extract_text(&[page_num]) {
            let trimmed = raw_page_text.trim();
            if !trimmed.is_empty() {
                pages_text.push(format!("--- [Trang {page_num}] ---\n{trimmed}"));
            }
        }
    }

    let full_text = clean_extracted_text(&pages_text.join("\n\n"));
    if total_pages > 0 && full_text.is_empty() {
        return Err("lopdf không trích xuất được văn bản (cần fallback pypdf).".to_string());
    }
    let bad_chars = full_text.chars().filter(|&c| c == '\u{fffd}').count();
    let total_chars = full_text.chars().count().max(1);
    if bad_chars >= 10 || (bad_chars * 20 > total_chars) {
        return Err("lopdf phát hiện ký tự lỗi font/CMap (cần fallback pypdf).".to_string());
    }
    Ok((full_text, total_pages, is_encrypted))
}

#[derive(Clone, Debug)]
pub struct ChildChunkOut {
    pub index: usize,
    pub content: String,
    pub token_count: usize,
}

#[derive(Clone, Debug)]
pub struct ParentChunkOut {
    pub index: usize,
    pub heading: Option<String>,
    pub content: String,
    pub token_count: usize,
    pub children: Vec<ChildChunkOut>,
}

fn split_chunk_sentences(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let mut start = 0usize;
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if matches!(b, b'.' | b'!' | b'?' | b'\n')
            && i + 1 < bytes.len()
            && bytes[i + 1].is_ascii_whitespace()
        {
            let seg = text[start..=i].trim();
            if !seg.is_empty() {
                out.push(seg.to_string());
            }
            let mut next = i + 1;
            while next < bytes.len() && bytes[next].is_ascii_whitespace() {
                next += 1;
            }
            start = next;
            i = next;
            continue;
        }
        let ch_len = text[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        i += ch_len;
    }
    if start < text.len() {
        let tail = text[start..].trim();
        if !tail.is_empty() {
            out.push(tail.to_string());
        }
    }
    if out.is_empty() {
        vec![text.to_string()]
    } else {
        out
    }
}

fn create_child_chunks(
    parent_text: &str,
    target_child_tokens: usize,
    overlap_tokens: usize,
) -> Vec<ChildChunkOut> {
    let sentences = split_chunk_sentences(parent_text);
    let mut child_chunks = Vec::new();
    let mut current_sentences: Vec<String> = Vec::new();
    let mut current_tokens = 0usize;
    let mut child_idx = 0usize;

    for sent in sentences {
        let sent_tokens = estimate_tokens(&sent);
        if current_tokens + sent_tokens > target_child_tokens && !current_sentences.is_empty() {
            child_chunks.push(ChildChunkOut {
                index: child_idx,
                content: current_sentences.join(" "),
                token_count: current_tokens,
            });
            child_idx += 1;

            let mut overlap_accum = 0usize;
            let mut overlap_sentences: Vec<String> = Vec::new();
            for prev_sent in current_sentences.iter().rev() {
                let p_tokens = estimate_tokens(prev_sent);
                if overlap_accum + p_tokens <= overlap_tokens {
                    overlap_sentences.insert(0, prev_sent.clone());
                    overlap_accum += p_tokens;
                } else {
                    break;
                }
            }
            overlap_sentences.push(sent);
            current_tokens = overlap_sentences.iter().map(|s| estimate_tokens(s)).sum();
            current_sentences = overlap_sentences;
        } else {
            current_sentences.push(sent);
            current_tokens += sent_tokens;
        }
    }

    if !current_sentences.is_empty() {
        child_chunks.push(ChildChunkOut {
            index: child_idx,
            content: current_sentences.join(" "),
            token_count: current_tokens,
        });
    }
    child_chunks
}

pub fn hierarchical_chunk(
    text: &str,
    target_parent_tokens: usize,
    target_child_tokens: usize,
    child_overlap_tokens: usize,
) -> Vec<ParentChunkOut> {
    if text.trim().is_empty() {
        return Vec::new();
    }

    let mut sections: Vec<&str> = split_sections(text);
    if sections.len() <= 1 {
        sections = text.split("\n\n").collect();
    }

    let mut parent_chunks = Vec::new();
    let mut current_section_texts: Vec<&str> = Vec::new();
    let mut current_parent_tokens = 0usize;
    let mut current_heading: Option<String> = None;
    let mut parent_idx = 0usize;

    for raw_sec in sections {
        let sec = raw_sec.trim();
        if sec.is_empty() {
            continue;
        }
        let sec_tokens = estimate_tokens(sec);
        let first_line = sec.split('\n').next().unwrap_or("").trim();
        let heading_candidate = if first_line.starts_with('#')
            || first_line.starts_with("---")
            || first_line.starts_with("===")
        {
            Some(re_heading_trim().replace_all(first_line, "").to_string())
        } else {
            None
        };

        let should_split_on_heading = heading_candidate.is_some()
            && !current_section_texts.is_empty()
            && current_parent_tokens >= 200;

        if should_split_on_heading
            || (current_parent_tokens + sec_tokens > target_parent_tokens
                && !current_section_texts.is_empty())
        {
            let parent_content = current_section_texts.join("\n\n");
            let children =
                create_child_chunks(&parent_content, target_child_tokens, child_overlap_tokens);
            parent_chunks.push(ParentChunkOut {
                index: parent_idx,
                heading: current_heading.take(),
                content: parent_content,
                token_count: current_parent_tokens,
                children,
            });
            parent_idx += 1;
            current_section_texts = vec![sec];
            current_parent_tokens = sec_tokens;
            current_heading = heading_candidate;
        } else {
            current_section_texts.push(sec);
            current_parent_tokens += sec_tokens;
            if current_heading.is_none() {
                if let Some(h) = heading_candidate {
                    current_heading = Some(h);
                }
            }
        }
    }

    if !current_section_texts.is_empty() {
        let parent_content = current_section_texts.join("\n\n");
        let children =
            create_child_chunks(&parent_content, target_child_tokens, child_overlap_tokens);
        parent_chunks.push(ParentChunkOut {
            index: parent_idx,
            heading: current_heading,
            content: parent_content,
            token_count: current_parent_tokens,
            children,
        });
    }

    parent_chunks
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn sha256_and_clean_text_work() {
        assert_eq!(
            calculate_sha256(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(clean_extracted_text("a\x00  b\r\n\r\n\r\nc"), "a b\n\nc");
    }

    #[test]
    fn parses_minimal_docx_with_paragraph_and_table() {
        let mut buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(Cursor::new(&mut buf));
            zw.start_file("word/document.xml", SimpleFileOptions::default())
                .unwrap();
            let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
                <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                  <w:body>
                    <w:p><w:r><w:t>Xin chào EKP &amp; R&amp;D</w:t></w:r></w:p>
                    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cột 1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Giá trị</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
                  </w:body>
                </w:document>"#;
            zw.write_all(xml.as_bytes()).unwrap();
            zw.finish().unwrap();
        }
        let (txt, paras, tables) = parse_docx(&buf).unwrap();
        assert!(txt.contains("Xin chào EKP & R&D"));
        assert!(txt.contains("Cột 1 | Giá trị"));
        assert_eq!(paras, 2);
        assert_eq!(tables, 1);
    }

    #[test]
    fn chunks_headings_and_children() {
        let doc = "# Điều 1\nĐây là nội dung điều 1. Câu thứ hai rất rõ ràng.\n\n# Điều 2\nNội dung điều 2.";
        let parents = hierarchical_chunk(doc, 1000, 200, 40);
        assert!(!parents.is_empty());
        assert!(!parents[0].children.is_empty());
    }
}
