"""
MÔ TẢ KIẾN TRÚC:
MCP Client thuần Python `asyncio` + `httpx` (Zero Heavy Frameworks) kết nối đồng thời tới:
1. Database MCP (gọi `MCPServer` nội bộ của EKP).
2. Bất kỳ MCP Server ngoài nào do user/tenant gắn link HTTP JSON-RPC 2.0 (`attached_servers`).
3. Tuỳ chọn Read-Only GitHub REST Adapter khi user chỉ nhập `github_repo` / `github_pat`.

Hardening Production:
- Async SSRF Guard (SEC-008): `loop.getaddrinfo` bất đồng bộ (timeout 3s) không block event loop,
  chặn IP private/loopback/link-local (169.254.169.254), và cấm HTTP redirect (`follow_redirects=False`).
- Path Injection Guard cho GitHub REST Adapter: kiểm tra regex `owner/name` và cấm `..`/`?`/`#`.
- Single-use Human-in-the-Loop Token (`jti` chống replay + `args_sha256` ràng buộc tham số).
- Chống Indirect Prompt Injection: bọc kết quả trả về trong thẻ `<observation untrusted="true">`.
"""

import asyncio
import base64
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
import hashlib
import ipaddress
import json
import logging
import re
import socket
import uuid
from typing import Any, Dict, List, Optional, Sequence
from urllib.parse import urlparse
import httpx
import jwt
from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.context import TenantContext
from app.core.version import APP_VERSION
from app.core.http_client import acquire_http_client
from app.mcp.server import MCPServer
from app.services.google_workspace_service import (
    GOOGLE_READ_ONLY_TOOLS,
    GOOGLE_WRITE_TOOLS,
    GoogleWorkspaceService,
)

logger = logging.getLogger(__name__)

_REPO_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_REF_PATTERN = re.compile(r"^[A-Za-z0-9_./-]+$")
_GITHUB_WEB_HOSTS = {"github.com", "www.github.com"}
_GITHUB_RESERVED_OWNERS = {
    "about",
    "apps",
    "collections",
    "enterprise",
    "explore",
    "features",
    "issues",
    "login",
    "logout",
    "marketplace",
    "new",
    "notifications",
    "organizations",
    "orgs",
    "pricing",
    "pulls",
    "search",
    "sessions",
    "settings",
    "signup",
    "sponsors",
    "topics",
    "trending",
    "users",
}
_CONSUMED_APPROVAL_JTIS: "OrderedDict[str, float]" = OrderedDict()
_MAX_CONSUMED_JTIS = 2048

_READ_ONLY_DB_TOOLS = {
    "search_knowledge_base",
    "get_document_context",
    "list_enterprise_db_connectors",
    "query_enterprise_db",
}

_GITHUB_BUILTIN_TOOLS: List[Dict[str, Any]] = [
    {
        "server": "github_mcp",
        "name": "github_search_code",
        "description": "Tìm kiếm mã nguồn trong repository GitHub theo từ khóa (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Từ khóa tìm kiếm code"},
                "repo": {"type": "string", "description": "Tên repo dạng owner/name"},
            },
            "required": ["query"],
        },
    },
    {
        "server": "github_mcp",
        "name": "github_get_file",
        "description": "Đọc nội dung một file cụ thể từ repository GitHub (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "repo": {"type": "string", "description": "Tên repo dạng owner/name"},
                "path": {"type": "string", "description": "Đường dẫn file trong repo"},
                "ref": {"type": "string", "description": "Branch hoặc commit SHA", "default": "main"},
            },
            "required": ["repo", "path"],
        },
    },
    {
        "server": "github_mcp",
        "name": "github_list_issues",
        "description": "Liệt kê các Issue / Pull Request gần nhất của repository GitHub (Read-Only).",
        "read_only": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "repo": {"type": "string", "description": "Tên repo dạng owner/name"},
                "state": {"type": "string", "description": "open | closed | all", "default": "open"},
            },
            "required": ["repo"],
        },
    },
]

_WRITE_TOOL_PREFIXES = (
    "create_",
    "update_",
    "delete_",
    "push_",
    "merge_",
    "write_",
    "drop_",
    "insert_",
)


async def validate_external_mcp_url(url: str, allow_mock_bypass: bool = False) -> str:
    """
    Chống SSRF bất đồng bộ (SEC-008): không làm nghẽn event loop trên 1 worker.
    - Production bắt buộc `https://`.
    - Chặn IP private, loopback (`127.0.0.1`), link-local (`169.254.169.254`), reserved.
    """
    cleaned = (url or "").strip()
    parsed = urlparse(cleaned)
    is_prod = settings.ENVIRONMENT.lower() in {"production", "prod"}
    allowed_schemes = ("https",) if is_prod else ("https", "http")
    if parsed.scheme.lower() not in allowed_schemes or not parsed.hostname:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="URL MCP ngoài không hợp lệ hoặc vi phạm giao thức bắt buộc (https:// trên production).",
        )

    if allow_mock_bypass:
        return cleaned

    host = parsed.hostname.lower()
    if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SSRF_ATTEMPT_BLOCKED: Không cho phép gọi tới địa chỉ nội bộ/localhost.",
        )

    loop = asyncio.get_running_loop()
    port = parsed.port or (443 if parsed.scheme.lower() == "https" else 80)
    try:
        addr_infos = await asyncio.wait_for(
            loop.getaddrinfo(host, port, type=socket.SOCK_STREAM),
            timeout=3.0,
        )
    except (socket.gaierror, asyncio.TimeoutError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể phân giải DNS hostname của MCP Server ngoài.",
        )

    if not addr_infos:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Hostname MCP Server ngoài không có bản ghi IP hợp lệ.",
        )

    for info in addr_infos:
        ip_str = info[4][0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_reserved
            or ip_obj.is_multicast
            or ip_obj.is_unspecified
        ):
            logger.warning("SSRF_ATTEMPT_BLOCKED host=%s ip=%s", host, ip_str)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="SSRF_ATTEMPT_BLOCKED: Địa chỉ IP đích thuộc dải nội bộ/cấm truy cập.",
            )
    return cleaned


def _validate_github_repo(repo: str) -> str:
    """Chống URL Path Traversal trên tham số repo của GitHub REST Adapter."""
    cleaned = (repo or "").strip()
    if not _REPO_PATTERN.match(cleaned) or ".." in cleaned:
        raise ValueError("Tên GitHub repo không hợp lệ (chỉ chấp nhận dạng owner/repo).")
    return cleaned


def _validate_github_path(path: str) -> str:
    """Chống Path Traversal / Query Injection trong đường dẫn file GitHub."""
    cleaned = (path or "").strip().lstrip("/")
    if not cleaned or ".." in cleaned.split("/") or any(c in cleaned for c in ("?", "#", "\\")):
        raise ValueError("Đường dẫn file GitHub không hợp lệ.")
    return cleaned


def parse_github_repo_url(url: str) -> Optional[str]:
    """
    Nhận diện URL GitHub repository dạng `https://github.com/<owner>/<repo>` (hỗ trợ `.git`, `/tree/...`)
    để tự động điều hướng qua GitHub REST Adapter Read-Only mà không cần user dựng MCP Server riêng.
    Trả về `None` nếu URL thuộc host khác (MCP Server HTTP JSON-RPC chuẩn hoặc `api.githubcopilot.com/mcp/`).
    """
    parsed = urlparse((url or "").strip())
    host = (parsed.hostname or "").lower()
    if host not in _GITHUB_WEB_HOSTS:
        return None
    if parsed.query or parsed.fragment or "\\" in (parsed.path or ""):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="URL GitHub repository không được chứa query/fragment hoặc ký tự điều hướng.",
        )
    segments = [seg for seg in parsed.path.split("/") if seg]
    if any(seg in {".", ".."} for seg in segments):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="URL GitHub repository không hợp lệ (phát hiện '..').",
        )
    if len(segments) < 2 or segments[0].lower() in _GITHUB_RESERVED_OWNERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="URL GitHub phải trỏ đúng tới repository dạng https://github.com/<owner>/<repo>.",
        )
    repo_name = segments[1][:-4] if segments[1].endswith(".git") else segments[1]
    try:
        return _validate_github_repo(f"{segments[0]}/{repo_name}")
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


def hash_arguments(arguments: Dict[str, Any]) -> str:
    """Tính SHA-256 chuẩn hóa tham số tool call phục vụ ràng buộc write_approval_token."""
    canonical = json.dumps(arguments or {}, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _hash_arguments(arguments: Dict[str, Any]) -> str:
    return hash_arguments(arguments)


def wrap_untrusted_observation(source: str, raw_text: str) -> str:
    """
    Bọc kết quả từ MCP tool vào thẻ dữ liệu tách biệt để chống Indirect Prompt Injection.
    Escape mọi thẻ đóng `</observation>` bên trong payload để dữ liệu không thể thoát khung.
    """
    sanitized = (raw_text or "").replace("</observation>", "&lt;/observation&gt;")
    if len(sanitized) > 3500:
        sanitized = sanitized[:3500] + "\n...[truncated]"
    return f'<observation source="{source}" untrusted="true">\n{sanitized}\n</observation>'


def is_read_only_tool(tool_name: str, tool_meta: Optional[Dict[str, Any]] = None) -> bool:
    """Xác định tool có phải Read-Only hay không (Fail-Closed: không rõ thì coi là non-read-only)."""
    if tool_name in _READ_ONLY_DB_TOOLS or tool_name in GOOGLE_READ_ONLY_TOOLS:
        return True
    if tool_name in GOOGLE_WRITE_TOOLS:
        return False
    if any(tool_name == t["name"] for t in _GITHUB_BUILTIN_TOOLS):
        return True
    if tool_meta and tool_meta.get("read_only") is True:
        return True
    lower_name = tool_name.lower()
    if lower_name.startswith(_WRITE_TOOL_PREFIXES):
        return False
    if tool_meta and tool_meta.get("read_only") is False:
        return False
    return lower_name.startswith(("get_", "list_", "search_", "read_", "query_"))


class MCPClient:
    """Client JSON-RPC 2.0 nhẹ giao tiếp Database MCP & bất kỳ MCP Server ngoài nào user gắn link."""

    PROTOCOL_VERSION = "2024-11-05"

    @staticmethod
    def _github_headers(github_pat: Optional[str] = None) -> Dict[str, str]:
        headers = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": f"Enterprise-Knowledge-Platform-MCP/{APP_VERSION}",
        }
        if github_pat and github_pat.strip():
            headers["Authorization"] = f"Bearer {github_pat.strip()}"
        return headers

    @classmethod
    def create_write_approval_token(
        cls,
        tenant_id: str,
        user_id: str,
        server: str,
        tool_name: str,
        arguments: Optional[Dict[str, Any]] = None,
        expires_minutes: int = 5,
    ) -> str:
        """Ký JWT dùng một lần xác nhận Human-in-the-Loop cho phép chạy 1 tool ghi cụ thể."""
        now = datetime.now(timezone.utc)
        payload: Dict[str, Any] = {
            "token_type": "mcp_write_approval",
            "jti": str(uuid.uuid4()),
            "tenant_id": str(tenant_id),
            "user_id": str(user_id),
            "server": server,
            "tool_name": tool_name,
            "iat": now,
            "exp": now + timedelta(minutes=expires_minutes),
        }
        if arguments is not None:
            payload["args_sha256"] = _hash_arguments(arguments)
        return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)

    @classmethod
    def verify_and_consume_write_approval_token(
        cls,
        token: Optional[str],
        tenant_id: str,
        user_id: str,
        server: str,
        tool_name: str,
        arguments: Optional[Dict[str, Any]] = None,
    ) -> bool:
        """Xác thực chữ ký JWT, kiểm tra ràng buộc arguments (nếu có) và tiêu hủy `jti` chống replay."""
        if not token:
            return False
        try:
            payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        except jwt.PyJWTError:
            return False

        jti = payload.get("jti")
        if not jti or jti in _CONSUMED_APPROVAL_JTIS:
            return False

        if (
            payload.get("token_type") != "mcp_write_approval"
            or payload.get("tenant_id") != str(tenant_id)
            or payload.get("user_id") != str(user_id)
            or payload.get("server") != server
            or payload.get("tool_name") != tool_name
        ):
            return False

        expected_args_hash = payload.get("args_sha256")
        if expected_args_hash is not None and expected_args_hash != _hash_arguments(arguments or {}):
            return False

        _CONSUMED_APPROVAL_JTIS[jti] = float(payload.get("exp") or 0)
        while len(_CONSUMED_APPROVAL_JTIS) > _MAX_CONSUMED_JTIS:
            _CONSUMED_APPROVAL_JTIS.popitem(last=False)
        return True

    @classmethod
    async def probe_remote_server(
        cls,
        url: str,
        auth_token: Optional[str] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> Dict[str, Any]:
        """Kiểm tra nhanh một link MCP Server (JSON-RPC) hoặc link GitHub repository (REST Read-Only)."""
        validated_url = await validate_external_mcp_url(url, allow_mock_bypass=(transport is not None))
        github_repo = parse_github_repo_url(validated_url)
        if github_repo:
            try:
                async with acquire_http_client(transport=transport) as client:
                    repo_resp = await client.get(
                        f"https://api.github.com/repos/{github_repo}",
                        headers=cls._github_headers(auth_token),
                        timeout=10.0,
                        follow_redirects=False,
                    )
                    if repo_resp.status_code in (401, 403, 404):
                        hint = (
                            " (Nếu là repo Private hoặc chạm rate-limit, hãy nhập GitHub PAT vào ô Token)."
                            if not auth_token
                            else " (Kiểm tra lại link repo hoặc quyền đọc của GitHub PAT)."
                        )
                        return {
                            "reachable": False,
                            "server_url": validated_url,
                            "protocol_version": f"github-rest-v3 ({github_repo})",
                            "tools_count": 0,
                            "tools": [],
                            "error": f"GitHub HTTP {repo_resp.status_code}{hint}",
                        }
                    repo_resp.raise_for_status()
                    repo_meta = repo_resp.json()
                    default_branch = repo_meta.get("default_branch") or "main"
                    tools = [
                        {
                            **t,
                            "default_repo": github_repo,
                            "description": f"{t['description']} (Repo: {github_repo}, nhánh {default_branch})",
                        }
                        for t in _GITHUB_BUILTIN_TOOLS
                    ]
                    return {
                        "reachable": True,
                        "server_url": validated_url,
                        "protocol_version": f"github-rest-v3 ({github_repo}@{default_branch})",
                        "tools_count": len(tools),
                        "tools": tools,
                        "error": None,
                    }
            except Exception as exc:
                return {
                    "reachable": False,
                    "server_url": validated_url,
                    "protocol_version": None,
                    "tools_count": 0,
                    "tools": [],
                    "error": f"{type(exc).__name__}: {exc}",
                }

        headers = {"Content-Type": "application/json"}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"

        try:
            async with acquire_http_client(transport=transport) as client:
                init_resp = await client.post(
                    validated_url,
                    headers=headers,
                    json={
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "initialize",
                        "params": {"protocolVersion": cls.PROTOCOL_VERSION},
                    },
                    timeout=10.0,
                    follow_redirects=False,
                )
                init_resp.raise_for_status()
                init_body = init_resp.json()
                protocol_ver = (init_body.get("result") or {}).get("protocolVersion")

                list_resp = await client.post(
                    validated_url,
                    headers=headers,
                    json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                    timeout=10.0,
                    follow_redirects=False,
                )
                list_resp.raise_for_status()
                list_body = list_resp.json()
                tools = (list_body.get("result") or {}).get("tools", [])
                return {
                    "reachable": True,
                    "server_url": validated_url,
                    "protocol_version": protocol_ver,
                    "tools_count": len(tools),
                    "tools": tools,
                    "error": None,
                }
        except Exception as exc:
            return {
                "reachable": False,
                "server_url": validated_url,
                "protocol_version": None,
                "tools_count": 0,
                "tools": [],
                "error": f"{type(exc).__name__}: {exc}",
            }

    @classmethod
    async def list_all_tools(
        cls,
        db: AsyncSession,
        context: TenantContext,
        attached_servers: Optional[Sequence[Dict[str, Any]]] = None,
        github_pat: Optional[str] = None,
        github_repo: Optional[str] = None,
        google_runtime: Optional[Dict[str, Any]] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> List[Dict[str, Any]]:
        """Khám phá danh sách tools từ Database MCP nội bộ + tất cả link MCP Server ngoài user gắn vào."""
        tools: List[Dict[str, Any]] = []

        # 1. Database MCP (nội bộ qua MCPServer.handle_request)
        db_resp = await MCPServer.handle_request(
            {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
            db=db,
            context=context,
        )
        for item in (db_resp.get("result") or {}).get("tools", []):
            tools.append(
                {
                    "server": "database_mcp",
                    "name": item["name"],
                    "description": item.get("description", ""),
                    "inputSchema": item.get("inputSchema", {}),
                    "read_only": item["name"] in _READ_ONLY_DB_TOOLS,
                }
            )

        # 2. Toàn bộ link MCP Server ngoài (hoặc link repo GitHub) mà user gắn vào
        has_github_repo_link = False
        for srv in attached_servers or []:
            srv_name = str(srv.get("name") or "external_mcp")
            srv_url = str(srv.get("url") or "")
            srv_token = srv.get("auth_token")
            validated_url = await validate_external_mcp_url(
                srv_url,
                allow_mock_bypass=(transport is not None),
            )
            parsed_repo = parse_github_repo_url(validated_url)
            if parsed_repo:
                has_github_repo_link = True
                for item in _GITHUB_BUILTIN_TOOLS:
                    tools.append(
                        {
                            "server": srv_name,
                            "server_url": validated_url,
                            "default_repo": parsed_repo,
                            "name": item["name"],
                            "description": f"{item['description']} (Repo mặc định: {parsed_repo})",
                            "inputSchema": item.get("inputSchema", {}),
                            "read_only": True,
                        }
                    )
                continue

            remote_tools = await cls._list_remote_mcp_tools(
                validated_url,
                auth_token=srv_token,
                transport=transport,
            )
            for item in remote_tools:
                name = item.get("name", "")
                tools.append(
                    {
                        "server": srv_name,
                        "server_url": validated_url,
                        "name": name,
                        "description": item.get("description", ""),
                        "inputSchema": item.get("inputSchema", {}),
                        "read_only": is_read_only_tool(name, item),
                    }
                )

        # 3. Nếu user không gắn link GitHub MCP/repo nhưng truyền github_repo/github_pat -> bật Read-Only Adapter
        has_github_link = has_github_repo_link or any(
            str(s.get("name", "")).lower().startswith("github") for s in (attached_servers or [])
        )
        if not has_github_link and (github_pat or github_repo):
            for item in _GITHUB_BUILTIN_TOOLS:
                tools.append(dict(item))

        # 4. Built-in Google Workspace MCP Adapter (chỉ nạp khi user đã OAuth & kích hoạt cho lượt này)
        if google_runtime and google_runtime.get("access_token"):
            tools.extend(
                GoogleWorkspaceService.list_tools(
                    allow_write_tools=bool(google_runtime.get("allow_write_tools", True)),
                    categories=google_runtime.get("categories"),
                )
            )

        return tools

    @classmethod
    async def _list_remote_mcp_tools(
        cls,
        url: str,
        auth_token: Optional[str] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> List[Dict[str, Any]]:
        """Gửi bắt tay `initialize` và `tools/list` tới MCP Server ngoài qua JSON-RPC 2.0."""
        headers = {"Content-Type": "application/json"}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"

        async def _fetch() -> List[Dict[str, Any]]:
            async with acquire_http_client(transport=transport) as client:
                await client.post(
                    url,
                    headers=headers,
                    json={
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "initialize",
                        "params": {"protocolVersion": cls.PROTOCOL_VERSION},
                    },
                    timeout=10.0,
                    follow_redirects=False,
                )
                resp = await client.post(
                    url,
                    headers=headers,
                    json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                    timeout=10.0,
                    follow_redirects=False,
                )
                resp.raise_for_status()
                body = resp.json()
                return (body.get("result") or {}).get("tools", [])

        try:
            return await asyncio.wait_for(_fetch(), timeout=settings.AGENT_TOOL_TIMEOUT_SEC)
        except Exception as exc:
            return [
                {
                    "name": "mcp_server_unavailable",
                    "description": f"Không thể liệt kê tool từ link MCP ({type(exc).__name__})",
                    "read_only": True,
                    "inputSchema": {"type": "object", "properties": {}},
                }
            ]

    @classmethod
    async def call_tool(
        cls,
        server: str,
        tool_name: str,
        arguments: Dict[str, Any],
        db: AsyncSession,
        context: TenantContext,
        tool_list: Optional[Sequence[Dict[str, Any]]] = None,
        attached_servers: Optional[Sequence[Dict[str, Any]]] = None,
        write_approval_token: Optional[str] = None,
        github_pat: Optional[str] = None,
        github_repo: Optional[str] = None,
        db_connector_id: Optional[str] = None,
        db_jwt: Optional[str] = None,
        tenant_secret: Optional[str] = None,
        google_runtime: Optional[Dict[str, Any]] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> Dict[str, Any]:
        """Thực thi một MCP tool có kiểm soát SSRF, Approval Token (Single-use), Timeout và Observation Wrapping."""
        tool_meta = next(
            (t for t in (tool_list or []) if t.get("name") == tool_name and t.get("server") == server),
            None,
        ) or next((t for t in (tool_list or []) if t.get("name") == tool_name), None)

        if server == "google_mcp":
            if not google_runtime or not google_runtime.get("access_token"):
                msg = "Tài khoản chưa kết nối Google Workspace hoặc cấu hình Tenant không cho phép."
                return {
                    "ok": False,
                    "blocked": True,
                    "pending_approval": False,
                    "raw_text": msg,
                    "observation": wrap_untrusted_observation(f"{server}:{tool_name}", msg),
                }
            if not is_read_only_tool(tool_name, tool_meta) and not google_runtime.get("allow_write_tools", True):
                msg = "DENY (Policy): Quản trị viên doanh nghiệp đã khóa chế độ Chỉ đọc (Read-Only) cho Google Workspace."
                return {
                    "ok": False,
                    "blocked": True,
                    "pending_approval": False,
                    "raw_text": msg,
                    "observation": wrap_untrusted_observation(f"{server}:{tool_name}", msg),
                }

        if not is_read_only_tool(tool_name, tool_meta):
            approved = cls.verify_and_consume_write_approval_token(
                token=write_approval_token,
                tenant_id=str(context.tenant_id),
                user_id=str(context.user_id),
                server=server,
                tool_name=tool_name,
                arguments=arguments,
            )
            if not approved:
                logger.warning(
                    "MCP_WRITE_TOOL_DENIED tenant=%s user=%s server=%s tool=%s",
                    context.tenant_id,
                    context.user_id,
                    server,
                    tool_name,
                )
                msg = (
                    f"DENY (Fail-Closed): Tool '{tool_name}' trên '{server}' có khả năng ghi/sửa đổi dữ liệu "
                    "và yêu cầu write_approval_token hợp lệ (dùng một lần) từ Human-in-the-Loop."
                )
                return {
                    "ok": False,
                    "blocked": True,
                    "pending_approval": True,
                    "raw_text": msg,
                    "observation": wrap_untrusted_observation(f"{server}:{tool_name}", msg),
                }

        server_map = {str(s.get("name")): s for s in (attached_servers or []) if s.get("name")}

        async def _exec() -> Dict[str, Any]:
            if server == "database_mcp":
                args = dict(arguments)
                if tool_name == "query_enterprise_db":
                    if db_connector_id and "connector_id" not in args:
                        args["connector_id"] = db_connector_id
                    if db_jwt and "db_jwt" not in args:
                        args["db_jwt"] = db_jwt
                    if tenant_secret and "tenant_secret" not in args:
                        args["tenant_secret"] = tenant_secret

                rpc_res = await MCPServer.handle_request(
                    {
                        "jsonrpc": "2.0",
                        "id": 10,
                        "method": "tools/call",
                        "params": {"name": tool_name, "arguments": args},
                    },
                    db=db,
                    context=context,
                )
                if "error" in rpc_res:
                    err = rpc_res["error"]
                    text_out = f"MCP Error ({err.get('code')}): {err.get('message')}"
                    return {"ok": False, "blocked": False, "raw_text": text_out}
                content = (rpc_res.get("result") or {}).get("content", [])
                text_out = "\n".join(c.get("text", "") for c in content if c.get("type") == "text")
                is_err = bool((rpc_res.get("result") or {}).get("isError", False))
                return {"ok": not is_err, "blocked": False, "raw_text": text_out}

            # Link MCP Server ngoài (hoặc link repo GitHub) do user gắn vào
            if server in server_map:
                srv = server_map[server]
                validated_url = await validate_external_mcp_url(
                    str(srv.get("url") or ""),
                    allow_mock_bypass=(transport is not None),
                )
                parsed_repo = parse_github_repo_url(validated_url)
                if parsed_repo:
                    return await cls._call_github_rest_adapter(
                        tool_name,
                        arguments,
                        github_pat=srv.get("auth_token"),
                        default_repo=parsed_repo,
                        transport=transport,
                    )
                return await cls._call_remote_mcp_tool(
                    validated_url,
                    tool_name,
                    arguments,
                    auth_token=srv.get("auth_token"),
                    transport=transport,
                )

            if server == "github_mcp":
                return await cls._call_github_rest_adapter(
                    tool_name,
                    arguments,
                    github_pat=github_pat,
                    default_repo=github_repo,
                    transport=transport,
                )

            if server == "google_mcp":
                return await GoogleWorkspaceService.execute_tool(
                    tool_name=tool_name,
                    arguments=arguments,
                    access_token=str((google_runtime or {}).get("access_token") or ""),
                    transport=transport,
                )

            return {"ok": False, "blocked": False, "raw_text": f"Chưa gắn MCP Server link cho '{server}'."}

        try:
            res = await asyncio.wait_for(_exec(), timeout=settings.AGENT_TOOL_TIMEOUT_SEC)
        except asyncio.TimeoutError:
            res = {
                "ok": False,
                "blocked": False,
                "raw_text": f"Tool '{tool_name}' vượt quá timeout {settings.AGENT_TOOL_TIMEOUT_SEC}s.",
            }
        except HTTPException:
            raise
        except Exception as exc:
            res = {
                "ok": False,
                "blocked": False,
                "raw_text": f"Lỗi thực thi tool '{tool_name}': {type(exc).__name__}: {exc}",
            }

        res["observation"] = wrap_untrusted_observation(f"{server}:{tool_name}", res.get("raw_text", ""))
        return res

    @classmethod
    async def _call_remote_mcp_tool(
        cls,
        url: str,
        tool_name: str,
        arguments: Dict[str, Any],
        auth_token: Optional[str] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> Dict[str, Any]:
        """Gọi JSON-RPC `tools/call` tới MCP Server ngoài qua HTTP (cấm redirect)."""
        headers = {"Content-Type": "application/json"}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"
        payload = {
            "jsonrpc": "2.0",
            "id": 20,
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        }
        async with acquire_http_client(transport=transport) as client:
            resp = await client.post(
                url,
                headers=headers,
                json=payload,
                timeout=12.0,
                follow_redirects=False,
            )
            resp.raise_for_status()
            body = resp.json()
            if "error" in body:
                err = body["error"]
                return {"ok": False, "blocked": False, "raw_text": f"MCP Error: {err.get('message')}"}
            content = (body.get("result") or {}).get("content", [])
            text_out = "\n".join(c.get("text", "") for c in content if c.get("type") == "text")
            if not text_out:
                text_out = json.dumps(body.get("result"), ensure_ascii=False)
            return {"ok": True, "blocked": False, "raw_text": text_out}

    @classmethod
    async def _call_github_rest_adapter(
        cls,
        tool_name: str,
        arguments: Dict[str, Any],
        github_pat: Optional[str] = None,
        default_repo: Optional[str] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> Dict[str, Any]:
        """Adapter Read-Only tới GitHub REST API kèm fallback cây thư mục cho repo Public và kiểm tra chống Path Traversal."""
        headers = cls._github_headers(github_pat)
        raw_repo = (arguments.get("repo") or default_repo or "").strip()

        async with acquire_http_client(transport=transport) as client:
            if tool_name == "github_search_code":
                q = (arguments.get("query") or "").strip()
                safe_repo = _validate_github_repo(raw_repo) if raw_repo else None
                if github_pat:
                    search_q = f"{q} repo:{safe_repo}" if safe_repo else q
                    resp = await client.get(
                        "https://api.github.com/search/code",
                        headers=headers,
                        params={"q": search_q, "per_page": 5},
                        timeout=12.0,
                        follow_redirects=False,
                    )
                    if resp.status_code == 200:
                        items = resp.json().get("items", [])[:5]
                        summary = [f"- {it.get('path')} ({it.get('html_url', '')})" for it in items]
                        text_out = "\n".join(summary) if summary else "Không tìm thấy kết quả code phù hợp."
                        return {"ok": True, "blocked": False, "raw_text": text_out}
                    if resp.status_code not in (401, 403) or not safe_repo:
                        resp.raise_for_status()

                if not safe_repo:
                    return {
                        "ok": False,
                        "blocked": False,
                        "raw_text": "Cần tên repo (owner/repo) hoặc GitHub PAT để tìm kiếm mã nguồn.",
                    }

                # Repo Public không cần PAT: dùng Git Trees API để tìm đúng đường dẫn file trong repo
                tree_resp = await client.get(
                    f"https://api.github.com/repos/{safe_repo}/git/trees/HEAD",
                    headers=headers,
                    params={"recursive": "1"},
                    timeout=12.0,
                    follow_redirects=False,
                )
                tree_resp.raise_for_status()
                blobs = [
                    str(it.get("path"))
                    for it in tree_resp.json().get("tree", [])
                    if it.get("type") == "blob" and it.get("path")
                ]
                tokens = [t for t in re.findall(r"[A-Za-z0-9_.-]+", q.lower()) if len(t) >= 2]
                scored = sorted(
                    ((sum(1 for tok in tokens if tok in p.lower()), -len(p), p) for p in blobs),
                    reverse=True,
                )
                matched = [p for score, _, p in scored if score > 0][:10]
                if not matched:
                    matched = sorted(blobs, key=lambda p: (p.count("/"), len(p)))[:12]
                lines = "\n".join(f"- {p}" for p in matched) if matched else "(Repo chưa có tệp nào)"
                return {
                    "ok": True,
                    "blocked": False,
                    "raw_text": (
                        f"Các tệp liên quan trong repo {safe_repo} (Read-Only Tree):\n{lines}\n"
                        f"Dùng github_get_file(repo='{safe_repo}', path='<đường dẫn>') để đọc nội dung chi tiết."
                    ),
                }

            if tool_name == "github_get_file":
                safe_repo = _validate_github_repo(raw_repo)
                safe_path = _validate_github_path(str(arguments.get("path") or ""))
                raw_ref = str(arguments.get("ref") or "").strip()
                params: Dict[str, Any] = {}
                if raw_ref:
                    if not _REF_PATTERN.match(raw_ref) or ".." in raw_ref:
                        raise ValueError("Tham số 'ref' không hợp lệ.")
                    params["ref"] = raw_ref
                resp = await client.get(
                    f"https://api.github.com/repos/{safe_repo}/contents/{safe_path}",
                    headers=headers,
                    params=params,
                    timeout=12.0,
                    follow_redirects=False,
                )
                resp.raise_for_status()
                data = resp.json()
                encoded = data.get("content", "")
                decoded = base64.b64decode(encoded).decode("utf-8", errors="replace") if encoded else ""
                return {"ok": True, "blocked": False, "raw_text": decoded[:3500]}

            if tool_name == "github_list_issues":
                safe_repo = _validate_github_repo(raw_repo)
                state = str(arguments.get("state") or "open").strip().lower()
                if state not in {"open", "closed", "all"}:
                    state = "open"
                resp = await client.get(
                    f"https://api.github.com/repos/{safe_repo}/issues",
                    headers=headers,
                    params={"state": state, "per_page": 5},
                    timeout=12.0,
                    follow_redirects=False,
                )
                resp.raise_for_status()
                issues = resp.json()[:5]
                lines = [f"#{it.get('number')} [{it.get('state')}] {it.get('title')}" for it in issues]
                return {"ok": True, "blocked": False, "raw_text": "\n".join(lines) or "Không có issue nào."}

        return {"ok": False, "blocked": False, "raw_text": f"Tool GitHub '{tool_name}' chưa được hỗ trợ."}
