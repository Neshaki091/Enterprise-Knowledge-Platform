use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

pub mod context_filter;
pub mod ingest;
pub mod sql_guard;

#[pyfunction]
#[pyo3(signature = (sql_query, allowed_tables, db_type = "postgresql"))]
fn validate_readonly_sql(
    py: Python<'_>,
    sql_query: &str,
    allowed_tables: Vec<String>,
    db_type: &str,
) -> PyResult<String> {
    let sql = sql_query.to_string();
    let db = db_type.to_string();
    py.allow_threads(move || sql_guard::validate_readonly_sql(&sql, &db, &allowed_tables))
        .map_err(PyValueError::new_err)
}

#[pyfunction]
fn estimate_tokens(text: &str) -> usize {
    context_filter::estimate_tokens(text)
}

#[pyfunction]
fn compress_plain_text(py: Python<'_>, query: &str, raw_text: &str, max_tokens: usize) -> String {
    let q = query.to_string();
    let raw = raw_text.to_string();
    py.allow_threads(move || context_filter::compress_plain_text(&q, &raw, max_tokens))
}

#[pyfunction]
fn filter_and_compress_candidates(
    py: Python<'_>,
    query: &str,
    candidates: Vec<(String, String, Option<String>, f64, String, Option<String>)>,
    max_chunks: usize,
    max_context_tokens: usize,
) -> (String, usize, usize, usize, usize, Vec<String>) {
    let q = query.to_string();
    let mapped: Vec<context_filter::FilterCandidate> = candidates
        .into_iter()
        .map(
            |(child_chunk_id, document_title, heading, rrf_score, parent_content, child_content)| {
                context_filter::FilterCandidate {
                    child_chunk_id,
                    document_title,
                    heading,
                    rrf_score,
                    parent_content,
                    child_content,
                }
            },
        )
        .collect();
    let out = py.allow_threads(move || {
        context_filter::filter_and_compress(&q, mapped, max_chunks, max_context_tokens)
    });
    (
        out.final_context,
        out.original_tokens,
        out.compressed_tokens,
        out.retained_chunks,
        out.dropped_chunks,
        out.retained_chunk_ids,
    )
}

#[pyfunction]
fn calculate_sha256(py: Python<'_>, data: &[u8]) -> String {
    let owned = data.to_vec();
    py.allow_threads(move || ingest::calculate_sha256(&owned))
}

#[pyfunction]
fn clean_extracted_text(py: Python<'_>, text: &str) -> String {
    let owned = text.to_string();
    py.allow_threads(move || ingest::clean_extracted_text(&owned))
}

#[pyfunction]
fn parse_xlsx(py: Python<'_>, data: &[u8]) -> PyResult<(String, Vec<String>)> {
    let owned = data.to_vec();
    py.allow_threads(move || ingest::parse_xlsx(&owned))
        .map_err(PyValueError::new_err)
}

#[pyfunction]
fn parse_docx(py: Python<'_>, data: &[u8]) -> PyResult<(String, usize, usize)> {
    let owned = data.to_vec();
    py.allow_threads(move || ingest::parse_docx(&owned))
        .map_err(PyValueError::new_err)
}

#[pyfunction]
fn parse_pdf(py: Python<'_>, data: &[u8]) -> PyResult<(String, usize, bool)> {
    let owned = data.to_vec();
    py.allow_threads(move || ingest::parse_pdf(&owned))
        .map_err(PyValueError::new_err)
}

type ChildTuple = (usize, String, usize);
type ParentTuple = (usize, Option<String>, String, usize, Vec<ChildTuple>);

#[pyfunction]
#[pyo3(signature = (text, target_parent_tokens = 1000, target_child_tokens = 200, child_overlap_tokens = 40))]
fn hierarchical_chunk(
    py: Python<'_>,
    text: &str,
    target_parent_tokens: usize,
    target_child_tokens: usize,
    child_overlap_tokens: usize,
) -> Vec<ParentTuple> {
    let owned = text.to_string();
    let parents = py.allow_threads(move || {
        ingest::hierarchical_chunk(
            &owned,
            target_parent_tokens,
            target_child_tokens,
            child_overlap_tokens,
        )
    });
    parents
        .into_iter()
        .map(|p| {
            let children = p
                .children
                .into_iter()
                .map(|c| (c.index, c.content, c.token_count))
                .collect();
            (p.index, p.heading, p.content, p.token_count, children)
        })
        .collect()
}

#[pymodule]
fn ekp_native(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(validate_readonly_sql, m)?)?;
    m.add_function(wrap_pyfunction!(estimate_tokens, m)?)?;
    m.add_function(wrap_pyfunction!(compress_plain_text, m)?)?;
    m.add_function(wrap_pyfunction!(filter_and_compress_candidates, m)?)?;
    m.add_function(wrap_pyfunction!(calculate_sha256, m)?)?;
    m.add_function(wrap_pyfunction!(clean_extracted_text, m)?)?;
    m.add_function(wrap_pyfunction!(parse_xlsx, m)?)?;
    m.add_function(wrap_pyfunction!(parse_docx, m)?)?;
    m.add_function(wrap_pyfunction!(parse_pdf, m)?)?;
    m.add_function(wrap_pyfunction!(hierarchical_chunk, m)?)?;
    Ok(())
}
