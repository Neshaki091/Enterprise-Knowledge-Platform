"""
Bộ kiểm thử cho lớp tăng tốc Rust PyO3 (`ekp_native` - v3.0.0):
1. SQL AST Guard (`sqlparser-rs`): CTE, subquery, clamping LIMIT <= 50, string literal, fail-closed.
2. ContextFilterPipeline: `filter_and_compress` & `compress_plain_text` trên tiếng Việt UTF-8.
3. Document Ingestion & Chunking: `calamine` (XLSX), `zip + quick-xml` (DOCX), `hierarchical_chunk`.
"""

import io
import os
import uuid
import docx
import openpyxl
import pytest

from app.schemas.search import SearchResultItem
from app.services.chunking_service import estimate_tokens, hierarchical_chunk
from app.services.context_filter import ContextFilterPipeline
from app.services.external_db_service import ExternalDBService
from app.services.native_bridge import is_native_available
from app.services.parsers import (
    calculate_sha256,
    clean_extracted_text,
    parse_docx,
    parse_xlsx,
)


def test_sql_ast_guard_cte_subquery_and_limit_clamp():
    """SQL AST Guard cho phép CTE + string literal, chặn bảng ngoài và ép LIMIT <= 50."""
    allowed = ["documents", "chunks"]

    ok_cte = ExternalDBService.validate_readonly_sql(
        "WITH d AS (SELECT id, title FROM documents) SELECT d.id FROM d JOIN chunks c ON c.document_id = d.id",
        allowed,
        db_type="postgresql",
    )
    assert "LIMIT 50" in ok_cte

    clamped = ExternalDBService.validate_readonly_sql(
        "SELECT id FROM documents LIMIT 500",
        allowed,
        db_type="postgresql",
    )
    assert clamped.endswith("LIMIT 50")

    ok_literal = ExternalDBService.validate_readonly_sql(
        "SELECT id FROM documents WHERE status = 'DELETE_PENDING'",
        allowed,
        db_type="postgresql",
    )
    assert "DELETE_PENDING" in ok_literal

    with pytest.raises(ValueError):
        ExternalDBService.validate_readonly_sql(
            "SELECT id FROM documents WHERE id IN (SELECT tenant_id FROM users)",
            allowed,
            db_type="postgresql",
        )

    with pytest.raises(ValueError):
        ExternalDBService.validate_readonly_sql(
            "DELETE FROM documents",
            allowed,
            db_type="postgresql",
        )

    with pytest.raises(ValueError):
        ExternalDBService.validate_readonly_sql(
            "SELECT id FROM documents; DROP TABLE documents",
            allowed,
            db_type="postgresql",
        )

    clamped_fetch = ExternalDBService.validate_readonly_sql(
        "SELECT id FROM documents FETCH FIRST 200 ROWS ONLY",
        allowed,
        db_type="postgresql",
    )
    assert clamped_fetch.endswith("LIMIT 50")
    assert "FETCH" not in clamped_fetch.upper()

    with pytest.raises(ValueError):
        ExternalDBService.validate_readonly_sql(
            "SELECT pg_read_file('/etc/passwd') FROM documents",
            allowed,
            db_type="postgresql",
        )


def test_context_filter_vietnamese_and_budget():
    """ContextFilterPipeline giữ câu trọng tâm tiếng Việt và khống chế ngân sách token."""
    candidates = [
        SearchResultItem(
            child_chunk_id=uuid.uuid4(),
            parent_chunk_id=uuid.uuid4(),
            document_id=uuid.uuid4(),
            document_title="Quy chế nhân sự",
            heading="Điều 4",
            parent_content=(
                "Nhân viên chính thức được hưởng 14 ngày phép năm.\n"
                "Mỗi tháng làm việc tích lũy 1 ngày phép.\n"
                "Nội dung giới thiệu chung không liên quan."
            ),
            child_content="Nhân viên chính thức được hưởng 14 ngày phép năm.",
            rrf_score=0.032,
        )
    ]
    ctx, stats = ContextFilterPipeline.filter_and_compress(
        "Nhân viên chính thức có bao nhiêu ngày phép?",
        candidates,
        max_chunks=3,
        max_context_tokens=550,
    )
    assert "14 ngày phép" in ctx
    assert stats["retained_chunks"] == 1
    assert stats["compressed_tokens"] <= 550

    long_raw = "\n".join(
        f"Dòng {i}: Giới hạn hệ thống là 16K TPM để tiết kiệm chi phí vận hành."
        for i in range(40)
    )
    compressed = ContextFilterPipeline.compress_plain_text("ngân sách 16K TPM", long_raw, max_tokens=120)
    assert estimate_tokens(compressed) <= 130
    assert "16K TPM" in compressed


def test_parsers_xlsx_docx_and_hierarchical_chunk():
    """XLSX (calamine), DOCX (quick-xml) và hierarchical_chunk hoạt động chính xác với tiếng Việt."""
    assert calculate_sha256(b"abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    assert clean_extracted_text("a\x00  b\r\n\r\n\r\nc") == "a b\n\nc"

    # Tạo XLSX thật trong RAM
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Nhân sự"
    ws.append(["Họ tên", "Số ngày phép"])
    ws.append(["Nguyễn Văn A", 14])
    xlsx_buf = io.BytesIO()
    wb.save(xlsx_buf)

    xlsx_text, xlsx_meta = parse_xlsx(xlsx_buf.getvalue())
    assert xlsx_meta["format"] == "xlsx"
    assert "Nhân sự" in xlsx_meta["sheets"]
    assert "Nguyễn Văn A | 14" in xlsx_text

    # Tạo DOCX thật trong RAM (kèm ký tự XML entity &amp; &lt; &gt;)
    doc = docx.Document()
    doc.add_paragraph("Quy định bảo mật nội bộ EKP & R&D <2026>.")
    tbl = doc.add_table(rows=1, cols=2)
    tbl.cell(0, 0).text = "Hạng mục"
    tbl.cell(0, 1).text = "RLS + AES-256-GCM"
    docx_buf = io.BytesIO()
    doc.save(docx_buf)

    docx_text, docx_meta = parse_docx(docx_buf.getvalue())
    assert docx_meta["format"] == "docx"
    assert "Quy định bảo mật nội bộ EKP & R&D <2026>." in docx_text
    assert "Hạng mục | RLS + AES-256-GCM" in docx_text

    parents = hierarchical_chunk(
        "# Điều 1\nNội dung điều 1 rất quan trọng. Câu thứ hai bổ sung chi tiết.\n\n# Điều 2\nNội dung điều 2.",
        target_parent_tokens=1000,
        target_child_tokens=200,
        child_overlap_tokens=40,
    )
    assert len(parents) >= 1
    assert len(parents[0].children) >= 1
    # Ghi nhận trạng thái native trong log kiểm thử
    if os.getenv("EKP_REQUIRE_NATIVE") == "true":
        assert is_native_available() is True
    else:
        assert isinstance(is_native_available(), bool)
