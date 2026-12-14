"""
MÔ TẢ KIẾN TRÚC:
Service Google Workspace (Built-in MCP Adapter + Intent Router) thuần Python `asyncio` + `httpx`.
- Định nghĩa 13 MCP tools gọn token phủ 5 dịch vụ: Drive Search, Google Docs, Google Sheets,
  Google Calendar và Gmail (Đọc + Tạo bản nháp).
- Bộ phân loại ý định `GoogleIntentRouter` thuần Python (<0.1ms, 0 LLM calls) quyết định:
  1. Câu hỏi nội bộ có được giữ nguyên RAG 1 bước (`1 RPM`) hay cần Agent Google tools.
  2. Chỉ nạp đúng nhóm tools liên quan (Docs/Sheets tự kéo theo `drive` để tìm `file_id`),
     giúp giảm đáng kể prompt tokens ở bước 1 trong ngân sách `16K TPM`.
- Mọi thao tác Ghi đều được đánh dấu `read_only=False` để bắt buộc qua `write_approval_token` HITL.
"""

import base64
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import html
import logging
import re
from typing import Any, Dict, List, Optional, Sequence, Set
from urllib.parse import quote

import httpx

from app.core.http_client import acquire_http_client

logger = logging.getLogger(__name__)

_GOOGLE_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{3,160}$")
_A1_RANGE_PATTERN = re.compile(r"^[A-Za-z0-9_ '!:\-\.\u00C0-\u024F\u1E00-\u1EFF]{1,80}$")

GOOGLE_READ_ONLY_TOOLS: Set[str] = {
    "google_drive_search",
    "google_docs_get",
    "google_sheets_read",
    "google_calendar_list_events",
    "google_gmail_search",
    "google_gmail_get_message",
}

GOOGLE_WRITE_TOOLS: Set[str] = {
    "google_docs_create",
    "google_docs_append",
    "google_sheets_append_rows",
    "google_sheets_create",
    "google_calendar_create_event",
    "google_calendar_update_event",
    "google_gmail_create_draft",
}

GOOGLE_TOOL_DEFINITIONS: List[Dict[str, Any]] = [
    {
        "server": "google_mcp",
        "category": "drive",
        "name": "google_drive_search",
        "description": "Tìm kiếm tên và ID file Google Docs/Sheets/Folder trên Google Drive của người dùng (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Từ khóa tên file cần tìm"},
                "file_type": {
                    "type": "string",
                    "description": "all | doc | sheet | folder",
                    "default": "all",
                },
                "limit": {"type": "integer", "default": 10},
            },
            "required": ["query"],
        },
    },
    {
        "server": "google_mcp",
        "category": "docs",
        "name": "google_docs_get",
        "description": "Đọc nội dung văn bản của một file Google Docs theo document_id (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "document_id": {"type": "string", "description": "ID của Google Doc"},
            },
            "required": ["document_id"],
        },
    },
    {
        "server": "google_mcp",
        "category": "docs",
        "name": "google_docs_create",
        "description": "Tạo mới một tài liệu Google Docs (Write - cần người dùng xác nhận HITL).",
        "read_only": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Tiêu đề Google Doc mới"},
                "content": {"type": "string", "description": "Nội dung văn bản khởi tạo"},
            },
            "required": ["title"],
        },
    },
    {
        "server": "google_mcp",
        "category": "docs",
        "name": "google_docs_append",
        "description": "Chèn thêm đoạn văn bản vào cuối một Google Docs hiện có (Write - cần xác nhận HITL).",
        "read_only": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "document_id": {"type": "string", "description": "ID của Google Doc"},
                "text": {"type": "string", "description": "Nội dung cần chèn thêm"},
            },
            "required": ["document_id", "text"],
        },
    },
    {
        "server": "google_mcp",
        "category": "sheets",
        "name": "google_sheets_read",
        "description": "Đọc tên các sheet tab và dữ liệu ô từ Google Sheets theo spreadsheet_id (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "spreadsheet_id": {"type": "string", "description": "ID của Google Sheet"},
                "range_a1": {"type": "string", "description": "Vùng A1 ví dụ Sheet1!A1:F30", "default": "A1:Z40"},
            },
            "required": ["spreadsheet_id"],
        },
    },
    {
        "server": "google_mcp",
        "category": "sheets",
        "name": "google_sheets_append_rows",
        "description": "Thêm các dòng dữ liệu mới vào Google Sheets (Write - cần xác nhận HITL).",
        "read_only": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "spreadsheet_id": {"type": "string", "description": "ID của Google Sheet"},
                "range_a1": {"type": "string", "description": "Vùng bảng ví dụ Sheet1!A:D", "default": "A:Z"},
                "values": {
                    "type": "array",
                    "description": "Danh sách các dòng [[cột1, cột2], ...]",
                },
            },
            "required": ["spreadsheet_id", "values"],
        },
    },
    {
        "server": "google_mcp",
        "category": "sheets",
        "name": "google_sheets_create",
        "description": "Tạo mới một bảng tính Google Sheets (Write - cần xác nhận HITL).",
        "read_only": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Tên file Google Sheet mới"},
                "sheet_title": {"type": "string", "default": "Sheet1"},
                "headers": {"type": "array", "description": "Danh sách tên cột dòng đầu tiên"},
            },
            "required": ["title"],
        },
    },
    {
        "server": "google_mcp",
        "category": "calendar",
        "name": "google_calendar_list_events",
        "description": "Liệt kê các sự kiện lịch trên Google Calendar chính (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "time_min_iso": {"type": "string", "description": "Thời gian bắt đầu ISO-8601 UTC/offset"},
                "time_max_iso": {"type": "string", "description": "Thời gian kết thúc ISO-8601 UTC/offset"},
                "query": {"type": "string", "description": "Từ khóa tìm sự kiện"},
                "max_results": {"type": "integer", "default": 10},
            },
            "required": [],
        },
    },
    {
        "server": "google_mcp",
        "category": "calendar",
        "name": "google_calendar_create_event",
        "description": "Tạo sự kiện/cuộc họp mới trên Google Calendar (Write - cần xác nhận HITL).",
        "read_only": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "summary": {"type": "string", "description": "Tiêu đề cuộc họp / sự kiện"},
                "start_iso": {"type": "string", "description": "Thời gian bắt đầu ISO-8601 có múi giờ"},
                "end_iso": {"type": "string", "description": "Thời gian kết thúc ISO-8601 có múi giờ"},
                "description": {"type": "string"},
                "location": {"type": "string"},
                "attendees": {"type": "array", "description": "Danh sách email người tham dự"},
            },
            "required": ["summary", "start_iso", "end_iso"],
        },
    },
    {
        "server": "google_mcp",
        "category": "calendar",
        "name": "google_calendar_update_event",
        "description": "Cập nhật thông tin một sự kiện Google Calendar theo event_id (Write - cần xác nhận HITL).",
        "read_only": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "event_id": {"type": "string", "description": "ID sự kiện Calendar"},
                "summary": {"type": "string"},
                "start_iso": {"type": "string"},
                "end_iso": {"type": "string"},
                "description": {"type": "string"},
            },
            "required": ["event_id"],
        },
    },
    {
        "server": "google_mcp",
        "category": "gmail",
        "name": "google_gmail_search",
        "description": "Tìm kiếm và liệt kê email trong Gmail (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Truy vấn Gmail (ví dụ from:an@abc.com hoặc từ khóa)"},
                "max_results": {"type": "integer", "default": 8},
            },
            "required": [],
        },
    },
    {
        "server": "google_mcp",
        "category": "gmail",
        "name": "google_gmail_get_message",
        "description": "Đọc nội dung chi tiết một email Gmail theo message_id (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "message_id": {"type": "string", "description": "ID email trong Gmail"},
            },
            "required": ["message_id"],
        },
    },
    {
        "server": "google_mcp",
        "category": "gmail",
        "name": "google_gmail_create_draft",
        "description": "Tạo bản nháp email trong Gmail Drafts (không tự gửi đi; Write - cần xác nhận HITL).",
        "read_only": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "to": {"type": "string", "description": "Email người nhận"},
                "subject": {"type": "string", "description": "Tiêu đề email"},
                "body": {"type": "string", "description": "Nội dung thư"},
                "cc": {"type": "string", "description": "Email CC (tùy chọn)"},
            },
            "required": ["to", "subject", "body"],
        },
    },
]


class GoogleIntentRouter:
    """Phân loại ý định nhẹ bằng từ khóa thuần Python để tiết kiệm TPM cho chế độ Auto."""

    _CATEGORY_KEYWORDS: Dict[str, Sequence[str]] = {
        "gmail": (
            "gmail", "email", "mail", "hộp thư", "hop thu", "thư đến", "thu den",
            "soạn thư", "soan thu", "nháp", "nhap mail", "inbox", "draft",
        ),
        "calendar": (
            "calendar", "google lịch", "google lich", "lịch họp", "lich hop", "lịch làm việc",
            "cuộc họp", "cuoc hop", "đặt lịch", "dat lich", "tạo lịch", "tao lich",
            "sự kiện", "su kien", "meeting", "schedule", "lịch trình", "rảnh", "bận",
        ),
        "docs": (
            "google doc", "google docs", "gdoc", "gdocs", "docs.google.com", "tài liệu google",
            "tai lieu google", "file doc", "văn bản google",
        ),
        "sheets": (
            "google sheet", "google sheets", "gsheet", "gsheets", "sheets.google.com",
            "spreadsheet", "bảng tính", "bang tinh", "trang tính", "trang tinh",
            "thêm dòng", "them dong",
        ),
        "drive": (
            "google drive", "gdrive", "drive.google.com", "tìm trên drive", "tim tren drive",
            "file trên drive", "file drive",
        ),
    }

    @classmethod
    def detect_categories(cls, query: str) -> Set[str]:
        """Trả về tập nhóm dịch vụ Google khớp câu hỏi; trả về rỗng nếu không có ý định Google."""
        text = re.sub(r"\s+", " ", (query or "").strip().lower())
        if not text:
            return set()

        matched: Set[str] = set()
        for category, patterns in cls._CATEGORY_KEYWORDS.items():
            if any(pat in text for pat in patterns):
                matched.add(category)

        # Hỗ trợ cụm tự nhiên "lịch của tôi", "kiểm tra lịch", "xem lịch", "ghi vào sheet", "file doc".
        if re.search(r"\b(lịch|lich)\b.*(hôm nay|ngày mai|tuần|tháng|của tôi|trống|rảnh|họp)", text):
            matched.add("calendar")
        if re.search(r"\b(doc|docs)\b", text) and any(
            k in text for k in ("google", "tạo", "chèn", "viết", "đọc", "mở", "tìm")
        ):
            matched.add("docs")
        if re.search(r"\b(sheet|sheets)\b", text):
            matched.add("sheets")
        if re.search(r"\b(drive)\b", text):
            matched.add("drive")

        # Docs / Sheets luôn cần drive_search để LLM tìm đúng document_id / spreadsheet_id từ tên file.
        if "docs" in matched or "sheets" in matched:
            matched.add("drive")
        return matched


def _validate_google_id(value: str, label: str) -> str:
    cleaned = (value or "").strip()
    if not _GOOGLE_ID_PATTERN.match(cleaned) or ".." in cleaned:
        raise ValueError(f"Tham số '{label}' không đúng định dạng Google ID hợp lệ.")
    return cleaned


def _validate_a1_range(value: Optional[str]) -> str:
    cleaned = (value or "A1:Z40").strip()
    if not _A1_RANGE_PATTERN.match(cleaned):
        raise ValueError("Tham số vùng bảng tính A1 chứa ký tự không hợp lệ.")
    return cleaned


def _sanitize_header(value: str) -> str:
    """Loại bỏ CR/LF để chống Email Header Injection trong Gmail Draft."""
    return re.sub(r"[\r\n]+", " ", (value or "")).strip()


def _escape_drive_query_literal(value: str) -> str:
    return (value or "").replace("\\", "\\\\").replace("'", "\\'")


def _extract_docs_plain_text(doc_json: Dict[str, Any]) -> str:
    """Trích xuất văn bản thuần sạch từ cấu trúc JSON Google Docs v1."""
    title = doc_json.get("title") or "Untitled Document"
    body = (doc_json.get("body") or {}).get("content") or []
    lines: List[str] = [f"Tiêu đề: {title}"]

    for block in body:
        paragraph = block.get("paragraph")
        if paragraph:
            parts: List[str] = []
            for elem in paragraph.get("elements") or []:
                text_run = elem.get("textRun")
                if text_run and text_run.get("content"):
                    parts.append(str(text_run["content"]))
            line = "".join(parts).strip()
            if line:
                lines.append(line)
            continue

        table = block.get("table")
        if table:
            for row in table.get("tableRows") or []:
                cell_texts: List[str] = []
                for cell in row.get("tableCells") or []:
                    buf: List[str] = []
                    for c_block in cell.get("content") or []:
                        c_para = c_block.get("paragraph")
                        if not c_para:
                            continue
                        for elem in c_para.get("elements") or []:
                            tr = elem.get("textRun")
                            if tr and tr.get("content"):
                                buf.append(str(tr["content"]).strip())
                    cell_texts.append(" ".join(t for t in buf if t))
                if any(cell_texts):
                    lines.append(" | ".join(cell_texts))

    return "\n".join(lines)[:12000]


def _extract_docs_end_index(doc_json: Dict[str, Any]) -> int:
    content = (doc_json.get("body") or {}).get("content") or []
    if not content:
        return 1
    last_end = content[-1].get("endIndex") or 1
    return max(1, int(last_end) - 1)


def _decode_base64url(data: str) -> str:
    if not data:
        return ""
    padded = data + "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8", errors="replace")


def _extract_gmail_body(payload: Dict[str, Any]) -> str:
    """Ưu tiên lấy `text/plain` từ MIME tree của Gmail; fallback sang strip HTML đơn giản."""
    plain_parts: List[str] = []
    html_parts: List[str] = []

    def _walk(node: Dict[str, Any]) -> None:
        mime = str(node.get("mimeType") or "").lower()
        body_data = (node.get("body") or {}).get("data")
        if body_data:
            decoded = _decode_base64url(str(body_data))
            if mime == "text/plain":
                plain_parts.append(decoded)
            elif mime == "text/html":
                html_parts.append(decoded)
        for child in node.get("parts") or []:
            if isinstance(child, dict):
                _walk(child)

    _walk(payload)
    if plain_parts:
        return "\n".join(plain_parts).strip()[:4000]
    if html_parts:
        raw_html = "\n".join(html_parts)
        stripped = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.IGNORECASE | re.DOTALL)
        stripped = re.sub(r"<[^>]+>", " ", stripped)
        return re.sub(r"\s+", " ", html.unescape(stripped)).strip()[:4000]
    return ""


def _ensure_iso_rfc3339(raw: str, default_offset: str = "+07:00") -> str:
    cleaned = (raw or "").strip()
    if not cleaned:
        raise ValueError("Thời gian sự kiện Calendar không được để trống.")
    if re.search(r"(Z|[+-]\d{2}:\d{2})$", cleaned):
        return cleaned
    if len(cleaned) == 10 and re.match(r"^\d{4}-\d{2}-\d{2}$", cleaned):
        return f"{cleaned}T09:00:00{default_offset}"
    if "T" in cleaned:
        return f"{cleaned}{default_offset}"
    raise ValueError(f"Định dạng thời gian ISO-8601 không hợp lệ: {cleaned}")


def format_write_approval_summary(tool_name: str, arguments: Dict[str, Any]) -> str:
    """Tạo mô tả tiếng Việt rõ ràng để hiển thị trên Thẻ Xác Nhận HITL của Chat UI."""
    args = arguments or {}
    if tool_name == "google_docs_create":
        return f"Tạo Google Doc mới: '{args.get('title', '')}'"
    if tool_name == "google_docs_append":
        preview = str(args.get("text") or "")[:80]
        return f"Chèn nội dung vào Google Doc ({args.get('document_id', '')}): \"{preview}\""
    if tool_name == "google_sheets_create":
        return f"Tạo Google Sheet mới: '{args.get('title', '')}'"
    if tool_name == "google_sheets_append_rows":
        rows = args.get("values") or []
        return f"Thêm {len(rows)} dòng vào Google Sheet ({args.get('spreadsheet_id', '')}, vùng {args.get('range_a1', 'A:Z')})"
    if tool_name == "google_calendar_create_event":
        return (
            f"Tạo sự kiện Google Calendar: '{args.get('summary', '')}' "
            f"({args.get('start_iso', '')} → {args.get('end_iso', '')})"
        )
    if tool_name == "google_calendar_update_event":
        return f"Cập nhật sự kiện Google Calendar ({args.get('event_id', '')})"
    if tool_name == "google_gmail_create_draft":
        return f"Tạo bản nháp Gmail gửi tới {args.get('to', '')} — Tiêu đề: '{args.get('subject', '')}'"
    return f"Thực thi thao tác ghi Google Workspace: {tool_name}"


class GoogleWorkspaceService:
    """Adapter Built-in Google Workspace MCP gọi trực tiếp Google REST APIs bằng httpx."""

    @classmethod
    def list_tools(
        cls,
        *,
        allow_write_tools: bool = True,
        categories: Optional[Set[str]] = None,
    ) -> List[Dict[str, Any]]:
        """Lọc danh sách tool theo chính sách Read-Only của Tenant và nhóm dịch vụ cần thiết."""
        tools: List[Dict[str, Any]] = []
        for item in GOOGLE_TOOL_DEFINITIONS:
            if not allow_write_tools and not item["read_only"]:
                continue
            if categories is not None and len(categories) > 0 and item["category"] not in categories:
                continue
            tools.append(
                {
                    "server": "google_mcp",
                    "name": item["name"],
                    "description": item["description"],
                    "inputSchema": item["inputSchema"],
                    "read_only": item["read_only"],
                }
            )
        return tools

    @classmethod
    async def execute_tool(
        cls,
        *,
        tool_name: str,
        arguments: Dict[str, Any],
        access_token: str,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> Dict[str, Any]:
        """Thực thi một Google Workspace tool (chỉ gọi domain chính thức Google, cấm redirect)."""
        if not access_token:
            return {
                "ok": False,
                "blocked": False,
                "raw_text": "Người dùng chưa kết nối tài khoản Google hoặc phiên OAuth đã hết hạn.",
                "data": {},
            }

        headers = {
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        }
        args = arguments or {}

        async with acquire_http_client(transport=transport) as client:
            if tool_name == "google_drive_search":
                return await cls._drive_search(client, headers, args)
            if tool_name == "google_docs_get":
                return await cls._docs_get(client, headers, args)
            if tool_name == "google_docs_create":
                return await cls._docs_create(client, headers, args)
            if tool_name == "google_docs_append":
                return await cls._docs_append(client, headers, args)
            if tool_name == "google_sheets_read":
                return await cls._sheets_read(client, headers, args)
            if tool_name == "google_sheets_append_rows":
                return await cls._sheets_append_rows(client, headers, args)
            if tool_name == "google_sheets_create":
                return await cls._sheets_create(client, headers, args)
            if tool_name == "google_calendar_list_events":
                return await cls._calendar_list_events(client, headers, args)
            if tool_name == "google_calendar_create_event":
                return await cls._calendar_create_event(client, headers, args)
            if tool_name == "google_calendar_update_event":
                return await cls._calendar_update_event(client, headers, args)
            if tool_name == "google_gmail_search":
                return await cls._gmail_search(client, headers, args)
            if tool_name == "google_gmail_get_message":
                return await cls._gmail_get_message(client, headers, args)
            if tool_name == "google_gmail_create_draft":
                return await cls._gmail_create_draft(client, headers, args)

        return {
            "ok": False,
            "blocked": False,
            "raw_text": f"Tool Google Workspace '{tool_name}' chưa được hỗ trợ.",
            "data": {},
        }

    @classmethod
    async def _drive_search(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        query = str(args.get("query") or "").strip()
        file_type = str(args.get("file_type") or "all").strip().lower()
        limit = max(1, min(int(args.get("limit") or 10), 20))

        q_clauses = ["trashed = false"]
        if query:
            escaped = _escape_drive_query_literal(query)
            q_clauses.append(f"name contains '{escaped}'")
        mime_map = {
            "doc": "application/vnd.google-apps.document",
            "docs": "application/vnd.google-apps.document",
            "sheet": "application/vnd.google-apps.spreadsheet",
            "sheets": "application/vnd.google-apps.spreadsheet",
            "folder": "application/vnd.google-apps.folder",
        }
        if file_type in mime_map:
            q_clauses.append(f"mimeType = '{mime_map[file_type]}'")

        resp = await client.get(
            "https://www.googleapis.com/drive/v3/files",
            headers=headers,
            params={
                "q": " and ".join(q_clauses),
                "pageSize": limit,
                "fields": "files(id,name,mimeType,modifiedTime,webViewLink)",
                "supportsAllDrives": "true",
                "includeItemsFromAllDrives": "true",
                "corpora": "allDrives",
            },
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        files = resp.json().get("files") or []
        if not files:
            return {"ok": True, "blocked": False, "raw_text": "Không tìm thấy file phù hợp trên Google Drive.", "data": {"files": []}}
        lines = [
            f"- {f.get('name')} | id={f.get('id')} | type={f.get('mimeType')} | link={f.get('webViewLink', '')}"
            for f in files
        ]
        return {"ok": True, "blocked": False, "raw_text": "\n".join(lines), "data": {"files": files}}

    @classmethod
    async def _docs_get(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        doc_id = _validate_google_id(str(args.get("document_id") or ""), "document_id")
        resp = await client.get(
            f"https://docs.googleapis.com/v1/documents/{quote(doc_id, safe='')}",
            headers=headers,
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        doc_json = resp.json()
        text_out = _extract_docs_plain_text(doc_json)
        return {
            "ok": True,
            "blocked": False,
            "raw_text": text_out,
            "data": {"document_id": doc_id, "title": doc_json.get("title"), "url": f"https://docs.google.com/document/d/{doc_id}/edit"},
        }

    @classmethod
    async def _docs_create(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        title = str(args.get("title") or "").strip() or "Tài liệu mới"
        content = str(args.get("content") or "")
        resp = await client.post(
            "https://docs.googleapis.com/v1/documents",
            headers={**headers, "Content-Type": "application/json"},
            json={"title": title[:200]},
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        created = resp.json()
        doc_id = created.get("documentId", "")
        if content.strip() and doc_id:
            await client.post(
                f"https://docs.googleapis.com/v1/documents/{quote(doc_id, safe='')}:batchUpdate",
                headers={**headers, "Content-Type": "application/json"},
                json={"requests": [{"insertText": {"location": {"index": 1}, "text": content}}]},
                timeout=12.0,
                follow_redirects=False,
            )
        doc_url = f"https://docs.google.com/document/d/{doc_id}/edit" if doc_id else ""
        return {
            "ok": True,
            "blocked": False,
            "raw_text": f"Đã tạo Google Doc '{title}' (ID: {doc_id}). Link: {doc_url}",
            "data": {"document_id": doc_id, "title": title, "url": doc_url},
        }

    @classmethod
    async def _docs_append(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        doc_id = _validate_google_id(str(args.get("document_id") or ""), "document_id")
        text = str(args.get("text") or "")
        if not text.strip():
            raise ValueError("Nội dung cần chèn vào Google Doc không được rỗng.")

        get_resp = await client.get(
            f"https://docs.googleapis.com/v1/documents/{quote(doc_id, safe='')}",
            headers=headers,
            timeout=12.0,
            follow_redirects=False,
        )
        get_resp.raise_for_status()
        insert_idx = _extract_docs_end_index(get_resp.json())

        upd_resp = await client.post(
            f"https://docs.googleapis.com/v1/documents/{quote(doc_id, safe='')}:batchUpdate",
            headers={**headers, "Content-Type": "application/json"},
            json={"requests": [{"insertText": {"location": {"index": insert_idx}, "text": f"\n{text}"}}]},
            timeout=12.0,
            follow_redirects=False,
        )
        upd_resp.raise_for_status()
        doc_url = f"https://docs.google.com/document/d/{doc_id}/edit"
        return {
            "ok": True,
            "blocked": False,
            "raw_text": f"Đã chèn nội dung vào cuối Google Doc {doc_id}. Link: {doc_url}",
            "data": {"document_id": doc_id, "url": doc_url},
        }

    @classmethod
    async def _sheets_read(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        sheet_id = _validate_google_id(str(args.get("spreadsheet_id") or ""), "spreadsheet_id")
        range_a1 = _validate_a1_range(args.get("range_a1"))

        meta_resp = await client.get(
            f"https://sheets.googleapis.com/v4/spreadsheets/{quote(sheet_id, safe='')}",
            headers=headers,
            params={"fields": "properties.title,sheets.properties.title"},
            timeout=12.0,
            follow_redirects=False,
        )
        meta_resp.raise_for_status()
        meta = meta_resp.json()
        title = (meta.get("properties") or {}).get("title", "Spreadsheet")
        tabs = [((s.get("properties") or {}).get("title") or "") for s in (meta.get("sheets") or [])]

        val_resp = await client.get(
            f"https://sheets.googleapis.com/v4/spreadsheets/{quote(sheet_id, safe='')}/values/{quote(range_a1, safe='!:$')}",
            headers=headers,
            timeout=12.0,
            follow_redirects=False,
        )
        val_resp.raise_for_status()
        rows = (val_resp.json().get("values") or [])[:50]
        formatted_rows = [" | ".join(str(cell)[:120] for cell in row[:20]) for row in rows]
        text_out = (
            f"Spreadsheet: {title} (Tabs: {', '.join(t for t in tabs if t)})\n"
            + ("\n".join(formatted_rows) if formatted_rows else "(Vùng chọn trống)")
        )
        return {
            "ok": True,
            "blocked": False,
            "raw_text": text_out,
            "data": {
                "spreadsheet_id": sheet_id,
                "title": title,
                "tabs": tabs,
                "url": f"https://docs.google.com/spreadsheets/d/{sheet_id}/edit",
            },
        }

    @classmethod
    async def _sheets_append_rows(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        sheet_id = _validate_google_id(str(args.get("spreadsheet_id") or ""), "spreadsheet_id")
        range_a1 = _validate_a1_range(args.get("range_a1") or "A:Z")
        values = args.get("values") or []
        if not isinstance(values, list) or not values:
            raise ValueError("Tham số 'values' phải là mảng các dòng cần thêm.")

        resp = await client.post(
            f"https://sheets.googleapis.com/v4/spreadsheets/{quote(sheet_id, safe='')}/values/{quote(range_a1, safe='!:$')}:append",
            headers={**headers, "Content-Type": "application/json"},
            params={"valueInputOption": "USER_ENTERED", "insertDataOption": "INSERT_ROWS"},
            json={"values": values[:50]},
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        updated = resp.json().get("updates") or {}
        sheet_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/edit"
        return {
            "ok": True,
            "blocked": False,
            "raw_text": (
                f"Đã thêm {updated.get('updatedRows', len(values))} dòng vào Google Sheet "
                f"({updated.get('updatedRange', range_a1)}). Link: {sheet_url}"
            ),
            "data": {"spreadsheet_id": sheet_id, "updated_range": updated.get("updatedRange"), "url": sheet_url},
        }

    @classmethod
    async def _sheets_create(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        title = str(args.get("title") or "").strip() or "Bảng tính mới"
        sheet_title = str(args.get("sheet_title") or "Sheet1").strip() or "Sheet1"
        headers_row = args.get("headers") or []

        resp = await client.post(
            "https://sheets.googleapis.com/v4/spreadsheets",
            headers={**headers, "Content-Type": "application/json"},
            json={
                "properties": {"title": title[:200]},
                "sheets": [{"properties": {"title": sheet_title[:80]}}],
            },
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        created = resp.json()
        sheet_id = created.get("spreadsheetId", "")
        if sheet_id and isinstance(headers_row, list) and headers_row:
            await client.post(
                f"https://sheets.googleapis.com/v4/spreadsheets/{quote(sheet_id, safe='')}/values/{quote(f'{sheet_title}!A1', safe='!:$')}:append",
                headers={**headers, "Content-Type": "application/json"},
                params={"valueInputOption": "USER_ENTERED"},
                json={"values": [headers_row[:20]]},
                timeout=12.0,
                follow_redirects=False,
            )
        sheet_url = created.get("spreadsheetUrl") or (f"https://docs.google.com/spreadsheets/d/{sheet_id}/edit" if sheet_id else "")
        return {
            "ok": True,
            "blocked": False,
            "raw_text": f"Đã tạo Google Sheet '{title}' (ID: {sheet_id}). Link: {sheet_url}",
            "data": {"spreadsheet_id": sheet_id, "title": title, "url": sheet_url},
        }

    @classmethod
    async def _calendar_list_events(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        now_utc = datetime.now(timezone.utc)
        default_min = now_utc.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
        default_max = (now_utc + timedelta(days=14)).isoformat()

        params: Dict[str, Any] = {
            "singleEvents": "true",
            "orderBy": "startTime",
            "timeMin": _ensure_iso_rfc3339(args["time_min_iso"]) if args.get("time_min_iso") else default_min,
            "timeMax": _ensure_iso_rfc3339(args["time_max_iso"]) if args.get("time_max_iso") else default_max,
            "maxResults": max(1, min(int(args.get("max_results") or 10), 20)),
        }
        if args.get("query"):
            params["q"] = str(args["query"]).strip()[:120]

        resp = await client.get(
            "https://www.googleapis.com/calendar/v3/calendars/primary/events",
            headers=headers,
            params=params,
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        items = resp.json().get("items") or []
        if not items:
            return {"ok": True, "blocked": False, "raw_text": "Không có sự kiện nào trong khoảng thời gian yêu cầu.", "data": {"events": []}}

        lines: List[str] = []
        for ev in items:
            start = (ev.get("start") or {}).get("dateTime") or (ev.get("start") or {}).get("date") or ""
            end = (ev.get("end") or {}).get("dateTime") or (ev.get("end") or {}).get("date") or ""
            attendees = ", ".join(a.get("email", "") for a in (ev.get("attendees") or [])[:5] if a.get("email"))
            lines.append(
                f"- [{ev.get('id')}] {ev.get('summary') or '(Không tiêu đề)'} | {start} → {end}"
                + (f" | Khách mời: {attendees}" if attendees else "")
            )
        return {"ok": True, "blocked": False, "raw_text": "\n".join(lines), "data": {"events": items}}

    @classmethod
    async def _calendar_create_event(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        summary = str(args.get("summary") or "").strip() or "Cuộc họp mới"
        start_iso = _ensure_iso_rfc3339(str(args.get("start_iso") or ""))
        end_iso = _ensure_iso_rfc3339(str(args.get("end_iso") or ""))
        body: Dict[str, Any] = {
            "summary": summary[:250],
            "start": {"dateTime": start_iso},
            "end": {"dateTime": end_iso},
        }
        if args.get("description"):
            body["description"] = str(args["description"])[:2000]
        if args.get("location"):
            body["location"] = str(args["location"])[:250]
        if isinstance(args.get("attendees"), list) and args["attendees"]:
            body["attendees"] = [{"email": str(e).strip()} for e in args["attendees"][:20] if "@" in str(e)]

        resp = await client.post(
            "https://www.googleapis.com/calendar/v3/calendars/primary/events",
            headers={**headers, "Content-Type": "application/json"},
            json=body,
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        ev = resp.json()
        link = ev.get("htmlLink") or ""
        return {
            "ok": True,
            "blocked": False,
            "raw_text": f"Đã tạo sự kiện Google Calendar '{summary}' ({start_iso} → {end_iso}). Link: {link}",
            "data": {"event_id": ev.get("id"), "summary": summary, "url": link},
        }

    @classmethod
    async def _calendar_update_event(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        event_id = _validate_google_id(str(args.get("event_id") or ""), "event_id")
        patch: Dict[str, Any] = {}
        if args.get("summary"):
            patch["summary"] = str(args["summary"]).strip()[:250]
        if args.get("start_iso"):
            patch["start"] = {"dateTime": _ensure_iso_rfc3339(str(args["start_iso"]))}
        if args.get("end_iso"):
            patch["end"] = {"dateTime": _ensure_iso_rfc3339(str(args["end_iso"]))}
        if args.get("description") is not None:
            patch["description"] = str(args["description"])[:2000]
        if not patch:
            raise ValueError("Cần ít nhất 1 trường thay đổi khi cập nhật sự kiện Calendar.")

        resp = await client.patch(
            f"https://www.googleapis.com/calendar/v3/calendars/primary/events/{quote(event_id, safe='')}",
            headers={**headers, "Content-Type": "application/json"},
            json=patch,
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        ev = resp.json()
        link = ev.get("htmlLink") or ""
        return {
            "ok": True,
            "blocked": False,
            "raw_text": f"Đã cập nhật sự kiện Google Calendar ({event_id}). Link: {link}",
            "data": {"event_id": event_id, "url": link},
        }

    @classmethod
    async def _gmail_search(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        q = str(args.get("query") or "").strip()
        max_results = max(1, min(int(args.get("max_results") or 8), 12))
        params: Dict[str, Any] = {"maxResults": max_results}
        if q:
            params["q"] = q[:200]

        list_resp = await client.get(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages",
            headers=headers,
            params=params,
            timeout=12.0,
            follow_redirects=False,
        )
        list_resp.raise_for_status()
        msgs = (list_resp.json().get("messages") or [])[:max_results]
        if not msgs:
            return {"ok": True, "blocked": False, "raw_text": "Không tìm thấy email phù hợp trong Gmail.", "data": {"messages": []}}

        lines: List[str] = []
        details: List[Dict[str, Any]] = []
        for m in msgs:
            mid = _validate_google_id(str(m.get("id") or ""), "message_id")
            meta_resp = await client.get(
                f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{quote(mid, safe='')}",
                headers=headers,
                params={"format": "metadata", "metadataHeaders": ["Subject", "From", "Date"]},
                timeout=12.0,
                follow_redirects=False,
            )
            if meta_resp.status_code != 200:
                continue
            item = meta_resp.json()
            hdr_map = {
                str(h.get("name", "")).lower(): str(h.get("value", ""))
                for h in ((item.get("payload") or {}).get("headers") or [])
            }
            subj = hdr_map.get("subject", "(Không tiêu đề)")
            sender = hdr_map.get("from", "")
            date_val = hdr_map.get("date", "")
            snippet = str(item.get("snippet") or "")[:180]
            lines.append(f"- [id={mid}] {subj} | Từ: {sender} | Ngày: {date_val} | Tóm tắt: {snippet}")
            details.append({"id": mid, "subject": subj, "from": sender, "date": date_val})

        return {
            "ok": True,
            "blocked": False,
            "raw_text": "\n".join(lines) or "Không đọc được chi tiết danh sách email.",
            "data": {"messages": details},
        }

    @classmethod
    async def _gmail_get_message(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        mid = _validate_google_id(str(args.get("message_id") or ""), "message_id")
        resp = await client.get(
            f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{quote(mid, safe='')}",
            headers=headers,
            params={"format": "full"},
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        item = resp.json()
        payload = item.get("payload") or {}
        hdr_map = {str(h.get("name", "")).lower(): str(h.get("value", "")) for h in (payload.get("headers") or [])}
        body = _extract_gmail_body(payload) or str(item.get("snippet") or "")
        text_out = (
            f"Subject: {hdr_map.get('subject', '(Không tiêu đề)')}\n"
            f"From: {hdr_map.get('from', '')}\n"
            f"To: {hdr_map.get('to', '')}\n"
            f"Date: {hdr_map.get('date', '')}\n\n"
            f"{body}"
        )
        return {"ok": True, "blocked": False, "raw_text": text_out, "data": {"message_id": mid}}

    @classmethod
    async def _gmail_create_draft(
        cls,
        client: httpx.AsyncClient,
        headers: Dict[str, str],
        args: Dict[str, Any],
    ) -> Dict[str, Any]:
        to_addr = _sanitize_header(str(args.get("to") or ""))
        subject = _sanitize_header(str(args.get("subject") or ""))
        cc_addr = _sanitize_header(str(args.get("cc") or ""))
        body_text = str(args.get("body") or "")
        if not to_addr or "@" not in to_addr:
            raise ValueError("Địa chỉ email người nhận ('to') không hợp lệ.")

        msg = EmailMessage()
        msg["To"] = to_addr
        msg["Subject"] = subject or "(Không tiêu đề)"
        if cc_addr:
            msg["Cc"] = cc_addr
        msg.set_content(body_text)
        raw_b64 = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")

        resp = await client.post(
            "https://gmail.googleapis.com/gmail/v1/users/me/drafts",
            headers={**headers, "Content-Type": "application/json"},
            json={"message": {"raw": raw_b64}},
            timeout=12.0,
            follow_redirects=False,
        )
        resp.raise_for_status()
        draft = resp.json()
        draft_id = draft.get("id", "")
        return {
            "ok": True,
            "blocked": False,
            "raw_text": (
                f"Đã tạo bản nháp Gmail (Draft ID: {draft_id}) gửi tới {to_addr}. "
                "Vui lòng mở hộp thư Nháp Gmail (https://mail.google.com/mail/#drafts) để kiểm tra và gửi."
            ),
            "data": {"draft_id": draft_id, "to": to_addr, "url": "https://mail.google.com/mail/#drafts"},
        }
