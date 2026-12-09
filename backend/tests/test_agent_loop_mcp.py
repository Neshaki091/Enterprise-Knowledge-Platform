"""
MÔ TẢ KIẾN TRÚC:
Bộ kiểm thử toàn diện cho AI Agent Loop & Dynamic External MCP Links (`v2.7.0` Production-Hardened):
1. Đủ 6 trường mỗi vòng lặp (`context`, `plan`, `task`, `pretask_result`, `tool_list`, `status`) trên JSON & SSE.
2. User gắn link MCP Server bất kỳ (ad-hoc `mcp_servers` trong request + CRUD bảng `external_mcp_servers` mã hóa AES-256-GCM).
3. Async SSRF Guard (SEC-008) chặn `169.254.169.254`, `127.0.0.1`, `localhost`, redirect.
4. GitHub REST Adapter Path Injection Guard (`owner/repo`, cấm `..`/`?`/`#`).
5. Single-use Human-in-the-Loop `write_approval_token` (`jti` chống replay + `args_sha256` khóa tham số).
6. Chống Indirect Prompt Injection (`<observation untrusted="true">`), Bounded Loop (`MAX_AGENT_STEPS`),
   Quota Refund khi LLM fail và Disconnect Cancellation.
"""

import json
import uuid
import httpx
import jwt as pyjwt
import pytest
from httpx import AsyncClient

from app.agent.mcp_client import (
    MCPClient,
    _validate_github_path,
    _validate_github_repo,
    parse_github_repo_url,
    validate_external_mcp_url,
    wrap_untrusted_observation,
)
from app.agent.orchestrator import AgentOrchestrator
from app.core.config import settings
from app.core.context import TenantContext
from app.models.external_mcp_server import ExternalMCPServer
from app.schemas.agent import AdHocMCPServerLink, AgentLoopState, AgentQueryRequest
from app.services.external_mcp_service import ExternalMCPService
from app.services.quota_service import quota_manager


async def _register_token(client: AsyncClient, email: str, slug: str) -> str:
    """Đăng ký tenant & trả về Bearer access token."""
    await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "Password123!",
            "full_name": "Agent Tester",
            "tenant_name": f"Tenant {slug}",
            "tenant_slug": slug,
        },
    )
    res = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "Password123!"},
    )
    return res.json()["access_token"]


@pytest.mark.asyncio
async def test_agent_endpoints_require_auth(client: AsyncClient):
    """Fail-Closed: mọi endpoint /agent/* đều từ chối khi thiếu Bearer Token."""
    r1 = await client.post("/api/v1/agent/query", json={"query": "Kiểm tra", "mode": "mock"})
    r2 = await client.post("/api/v1/agent/stream", json={"query": "Kiểm tra", "mode": "mock"})
    r3 = await client.get("/api/v1/agent/mcp-servers")
    assert r1.status_code in (401, 403)
    assert r2.status_code in (401, 403)
    assert r3.status_code in (401, 403)


@pytest.mark.asyncio
async def test_agent_loop_emits_six_required_fields_and_sse(client: AsyncClient):
    """Mỗi vòng lặp Agent Loop (JSON & SSE) phải chứa đủ 6 trường: context, plan, task, pretask_result, tool_list, status."""
    token = await _register_token(client, "agent_fields@example.com", "agent-fields")
    headers = {"Authorization": f"Bearer {token}"}

    resp = await client.post(
        "/api/v1/agent/query",
        headers=headers,
        json={
            "query": "Tìm thông tin kiến trúc trong kho tri thức",
            "mode": "mock",
            "github_repo": "Neshaki091/Enterprise-Knowledge-Platform",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "completed"
    assert body["steps_executed"] >= 2
    assert len(body["trace"]) >= 3

    for step_state in body["trace"]:
        for required_key in ("context", "plan", "task", "pretask_result", "tool_list", "status"):
            assert required_key in step_state
        tool_names = {t["name"] for t in step_state["tool_list"]}
        assert "search_knowledge_base" in tool_names
        assert "github_search_code" in tool_names

    assert body["trace"][0]["pretask_result"] is None
    assert any(s["pretask_result"] and "<observation" in s["pretask_result"] for s in body["trace"])

    sse_resp = await client.post(
        "/api/v1/agent/stream",
        headers=headers,
        json={"query": "Tìm code trên GitHub", "mode": "mock", "github_repo": "org/repo"},
    )
    assert sse_resp.status_code == 200
    assert "event: agent_step" in sse_resp.text
    assert "event: tool_call" in sse_resp.text
    assert "event: tool_result" in sse_resp.text
    assert "event: done" in sse_resp.text


@pytest.mark.asyncio
async def test_user_can_attach_arbitrary_mcp_link_and_run_agent(db_session):
    """User gắn trực tiếp một link MCP Server tùy ý (ví dụ jira-mcp) và Agent tự khám phá + gọi tool."""
    async def mock_custom_mcp_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        method = body.get("method")
        if method == "initialize":
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2024-11-05"}})
        if method == "tools/list":
            return httpx.Response(
                200,
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "tools": [
                            {"name": "jira_search_issues", "description": "Tra cứu ticket Jira", "read_only": True, "inputSchema": {}}
                        ]
                    },
                },
            )
        if method == "tools/call":
            return httpx.Response(
                200,
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {"content": [{"type": "text", "text": "PROJ-101: Vá SSRF hoàn tất"}]},
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(mock_custom_mcp_handler)
    ctx = TenantContext(
        tenant_id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        email="custom_link@example.com",
        role="EMPLOYEE",
        department_id=None,
        is_superuser=False,
    )
    req = AgentQueryRequest(
        query="Kiểm tra ticket PROJ-101",
        mode="mock",
        mcp_servers=[
            AdHocMCPServerLink(
                name="jira-mcp",
                url="https://mock-jira.example.com/mcp",
                auth_token="secret_pat",
            )
        ],
    )
    res = await AgentOrchestrator.run(request=req, db=db_session, context=ctx, mcp_transport=transport)
    assert res.status == "completed"
    assert "PROJ-101" in res.answer
    first_tools = {(t["server"], t["name"]) for t in res.trace[0].tool_list}
    assert ("jira-mcp", "jira_search_issues") in first_tools


@pytest.mark.asyncio
async def test_saved_mcp_server_crud_and_token_encryption(client: AsyncClient, db_session, monkeypatch):
    """Lưu, liệt kê (ẩn token AES-256-GCM) và xóa đường link MCP Server theo Tenant."""
    token = await _register_token(client, "admin_mcp_links@example.com", "mcp-links-tenant")
    headers = {"Authorization": f"Bearer {token}"}

    async def fake_validate(url: str, allow_mock_bypass: bool = False) -> str:
        return url

    monkeypatch.setattr("app.services.external_mcp_service.validate_external_mcp_url", fake_validate)

    create_resp = await client.post(
        "/api/v1/agent/mcp-servers",
        headers=headers,
        json={
            "name": "github-enterprise",
            "server_url": "https://mcp.example.com/github",
            "auth_token": "ghp_super_secret_token_9876",
            "description": "GitHub MCP nội bộ",
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    assert created["name"] == "github-enterprise"
    assert created["auth_masked"].startswith("ghp_")
    assert "9876" in created["auth_masked"]
    assert "ghp_super_secret_token_9876" not in json.dumps(created)

    list_resp = await client.get("/api/v1/agent/mcp-servers", headers=headers)
    assert list_resp.status_code == 200
    assert len(list_resp.json()) == 1

    # Giải mã lại trong RAM khớp token ban đầu
    from sqlalchemy import select
    saved_obj = (
        await db_session.execute(select(ExternalMCPServer).where(ExternalMCPServer.id == uuid.UUID(created["id"])))
    ).scalar_one()
    assert saved_obj.encrypted_auth_token != "ghp_super_secret_token_9876"
    assert ExternalMCPService.decrypt_token(saved_obj) == "ghp_super_secret_token_9876"

    del_resp = await client.delete(f"/api/v1/agent/mcp-servers/{created['id']}", headers=headers)
    assert del_resp.status_code == 200


@pytest.mark.asyncio
async def test_mcp_write_token_is_single_use_and_argument_bound(client: AsyncClient, db_session):
    """write_approval_token chỉ dùng 1 lần (chống replay) và khớp đúng arguments đã duyệt."""
    token = await _register_token(client, "admin_approve@example.com", "admin-approve")
    headers = {"Authorization": f"Bearer {token}"}
    approved_args = {"repo": "org/app", "title": "Approved issue"}

    approve_resp = await client.post(
        "/api/v1/agent/approve-write",
        headers=headers,
        json={"server": "github_mcp", "tool_name": "create_issue", "arguments": approved_args, "expires_minutes": 5},
    )
    assert approve_resp.status_code == 200
    approval_token = approve_resp.json()["approval_token"]

    claims = pyjwt.decode(approval_token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    ctx = TenantContext(
        tenant_id=uuid.UUID(claims["tenant_id"]),
        user_id=uuid.UUID(claims["user_id"]),
        email="admin_approve@example.com",
        role="OWNER",
        department_id=None,
        is_superuser=False,
    )

    async def mock_github_mcp_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        if body.get("method") == "tools/call":
            return httpx.Response(
                200,
                json={"jsonrpc": "2.0", "id": body["id"], "result": {"content": [{"type": "text", "text": "Issue #42 created"}]}},
            )
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": body["id"], "result": {"tools": []}})

    transport = httpx.MockTransport(mock_github_mcp_handler)
    attached = [{"name": "github_mcp", "url": "https://mock-github.example.com/mcp", "auth_token": None}]
    tool_list = [{"server": "github_mcp", "name": "create_issue", "read_only": False}]

    # 1. Đổi tham số -> bị DENY (sai args_sha256)
    tampered_res = await MCPClient.call_tool(
        server="github_mcp",
        tool_name="create_issue",
        arguments={"repo": "org/other", "title": "Hacked"},
        db=db_session,
        context=ctx,
        tool_list=tool_list,
        attached_servers=attached,
        write_approval_token=approval_token,
        transport=transport,
    )
    assert tampered_res["blocked"] is True

    # 2. Đúng tham số -> thành công lần 1
    ok_res = await MCPClient.call_tool(
        server="github_mcp",
        tool_name="create_issue",
        arguments=approved_args,
        db=db_session,
        context=ctx,
        tool_list=tool_list,
        attached_servers=attached,
        write_approval_token=approval_token,
        transport=transport,
    )
    assert ok_res["ok"] is True

    # 3. Tái sử dụng cùng token lần 2 -> bị DENY (single-use jti consumed)
    replay_res = await MCPClient.call_tool(
        server="github_mcp",
        tool_name="create_issue",
        arguments=approved_args,
        db=db_session,
        context=ctx,
        tool_list=tool_list,
        attached_servers=attached,
        write_approval_token=approval_token,
        transport=transport,
    )
    assert replay_res["blocked"] is True


@pytest.mark.asyncio
async def test_ssrf_and_github_path_injection_guards():
    """SSRF Guard (async) chặn IP nội bộ và GitHub REST Validator chặn Path Traversal."""
    from fastapi import HTTPException

    for bad_url in (
        "http://169.254.169.254/latest/meta-data",
        "http://127.0.0.1:5432/mcp",
        "http://localhost:8000/mcp",
    ):
        with pytest.raises(HTTPException) as exc_info:
            await validate_external_mcp_url(bad_url)
        assert exc_info.value.status_code == 400

    with pytest.raises(ValueError):
        _validate_github_repo("owner/repo/../../../orgs/victim")
    with pytest.raises(ValueError):
        _validate_github_path("../../etc/passwd")
    assert _validate_github_repo("Neshaki091/Enterprise-Knowledge-Platform") == "Neshaki091/Enterprise-Knowledge-Platform"


@pytest.mark.asyncio
async def test_bounded_agent_loop_and_llm_quota_refund(db_session, monkeypatch):
    """Kiểm tra dừng cứng tại max_steps và hoàn token khi Cloud LLM lỗi upstream."""
    ctx = TenantContext(
        tenant_id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        email="loop@example.com",
        role="EMPLOYEE",
        department_id=None,
        is_superuser=False,
    )

    orig_acquire = quota_manager.acquire
    acquire_calls = 0

    async def tracked_acquire(*args, **kwargs):
        nonlocal acquire_calls
        acquire_calls += 1
        return await orig_acquire(*args, **kwargs)

    monkeypatch.setattr(quota_manager, "acquire", tracked_acquire)

    async def always_tool_with_quota(state, request, tenant_id, rpm_limit, tpm_limit, llm_transport=None):
        ok, _ = await quota_manager.acquire(tenant_id, estimated_tokens=200, rpm_limit=rpm_limit, tpm_limit=tpm_limit)
        assert ok is True
        return (
            {
                "plan": ["Loop step"],
                "task": "Call search again",
                "action": "tool_call",
                "tool_calls": [
                    {"server": "database_mcp", "name": "search_knowledge_base", "arguments": {"query": "policy", "top_k": 1}}
                ],
                "answer": "",
            },
            250,
        )

    monkeypatch.setattr(AgentOrchestrator, "_reason_step", always_tool_with_quota)
    req_fast = AgentQueryRequest(query="Kiểm tra fast", mode="mock", effort="fast")
    res_fast = await AgentOrchestrator.run(request=req_fast, db=db_session, context=ctx)
    assert res_fast.steps_executed == 2

    acquire_calls = 0
    req_high = AgentQueryRequest(query="Kiểm tra high bounded", mode="mock", effort="high", max_steps=3)
    res = await AgentOrchestrator.run(request=req_high, db=db_session, context=ctx)
    assert res.status == "max_steps_reached"
    assert res.steps_executed == 3
    assert acquire_calls == 3


@pytest.mark.asyncio
async def test_agent_loop_stops_on_client_disconnect(db_session):
    """Nếu client ngắt kết nối SSE, Agent Loop dừng ngay với status='cancelled'."""
    ctx = TenantContext(
        tenant_id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        email="cancel@example.com",
        role="EMPLOYEE",
        department_id=None,
        is_superuser=False,
    )

    async def always_disconnected() -> bool:
        return True

    req = AgentQueryRequest(query="Kiểm tra disconnect", mode="mock")
    events = [
        evt
        async for evt in AgentOrchestrator.run_stream(
            request=req,
            db=db_session,
            context=ctx,
            is_disconnected=always_disconnected,
        )
    ]
    assert len(events) == 1
    assert events[0]["event"] == "agent_step"
    assert events[0]["data"]["status"] == "cancelled"


def test_wrap_untrusted_observation_truncates_and_escapes():
    """Observation cắt ngưỡng 3500 ký tự và escape thẻ đóng </observation>."""
    payload = ("A" * 3600) + "</observation>"
    wrapped = wrap_untrusted_observation("database_mcp:query_enterprise_db", payload)
    assert "[truncated]" in wrapped
    assert wrapped.count("</observation>") == 1


@pytest.mark.asyncio
async def test_unified_chat_stream_fast_vs_high(client: AsyncClient):
    """Kiểm tra luồng /chat/stream hợp nhất: fast (1 bước RAG chunks) vs high (Agent Loop)."""
    token = await _register_token(client, "unified_chat@example.com", "unified-chat")
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Fast không gắn link MCP ngoài -> chạy 1-step RAG (events: data chunks/citations)
    r_fast = await client.post(
        "/api/v1/chat/stream",
        headers=headers,
        json={"query": "Chính sách bảo mật là gì", "mode": "mock", "effort": "fast"},
    )
    assert r_fast.status_code == 200
    assert '"type": "chunks"' in r_fast.text or '"type":"chunks"' in r_fast.text

    # 2. High -> chạy Agent Loop đa vòng qua chính /chat/stream (events: agent_step)
    r_high = await client.post(
        "/api/v1/chat/stream",
        headers=headers,
        json={"query": "Phân tích chính sách bảo mật đa bước", "mode": "mock", "effort": "high"},
    )
    assert r_high.status_code == 200
    assert "event: agent_step" in r_high.text
    assert "event: done" in r_high.text


@pytest.mark.asyncio
async def test_pasting_github_repo_url_routes_to_readonly_rest_adapter(db_session):
    """Chỉ cần dán thẳng link https://github.com/owner/repo (không cần PAT nếu public) là probe và Agent chạy được."""
    from fastapi import HTTPException

    assert parse_github_repo_url("https://github.com/Neshaki091/Enterprise-Knowledge-Platform") == "Neshaki091/Enterprise-Knowledge-Platform"
    assert parse_github_repo_url("https://github.com/org/app.git") == "org/app"
    assert parse_github_repo_url("https://api.githubcopilot.com/mcp/") is None

    for bad_gh in (
        "https://github.com/settings/tokens",
        "https://github.com/owner/repo/../../secret",
        "https://github.com/only-owner",
    ):
        with pytest.raises(HTTPException) as exc_info:
            parse_github_repo_url(bad_gh)
        assert exc_info.value.status_code == 400

    async def mock_github_api_handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url == "https://api.github.com/repos/Neshaki091/Enterprise-Knowledge-Platform":
            return httpx.Response(200, json={"full_name": "Neshaki091/Enterprise-Knowledge-Platform", "default_branch": "main"})
        if url.startswith("https://api.github.com/repos/Neshaki091/Enterprise-Knowledge-Platform/git/trees/HEAD"):
            return httpx.Response(
                200,
                json={
                    "tree": [
                        {"type": "blob", "path": "README.md"},
                        {"type": "blob", "path": "backend/app/agent/mcp_client.py"},
                    ]
                },
            )
        return httpx.Response(404, json={"message": "Not Found"})

    transport = httpx.MockTransport(mock_github_api_handler)
    probe_res = await MCPClient.probe_remote_server(
        "https://github.com/Neshaki091/Enterprise-Knowledge-Platform",
        auth_token=None,
        transport=transport,
    )
    assert probe_res["reachable"] is True
    assert probe_res["tools_count"] == 3
    assert "github-rest-v3" in str(probe_res["protocol_version"])

    ctx = TenantContext(
        tenant_id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        email="gh_repo_link@example.com",
        role="EMPLOYEE",
        department_id=None,
        is_superuser=False,
    )
    req = AgentQueryRequest(
        query="Kiểm tra file mcp_client trong repo",
        mode="mock",
        effort="fast",
        mcp_servers=[
            AdHocMCPServerLink(
                name="gh-ekp",
                url="https://github.com/Neshaki091/Enterprise-Knowledge-Platform",
                auth_token=None,
            )
        ],
    )
    res = await AgentOrchestrator.run(request=req, db=db_session, context=ctx, mcp_transport=transport)
    assert res.status == "completed"
    assert res.steps_executed == 2
    assert "backend/app/agent/mcp_client.py" in res.answer


def test_build_step_prompt_strips_internal_tenant_metadata():
    """Prompt gửi Cloud LLM không được rò rỉ tenant_id, user_id, allowed_departments hay URL MCP nội bộ."""
    tenant_uuid = "11111111-1111-1111-1111-111111111111"
    user_uuid = "22222222-2222-2222-2222-222222222222"
    dept_uuid = "33333333-3333-3333-3333-333333333333"
    connector_uuid = "44444444-4444-4444-4444-444444444444"
    secret_url = "https://internal-mcp.example.com/private-endpoint"

    full_context = {
        "tenant_id": tenant_uuid,
        "user_id": user_uuid,
        "effort": "high",
        "max_steps": 5,
        "query": "Kiểm tra bảng hợp đồng",
        "attached_mcp_servers": [{"name": "internal", "url": secret_url}],
        "github_repo": "org/repo",
        "db_connector_id": connector_uuid,
        "allowed_departments": [dept_uuid],
    }
    tools = [
        {
            "server": "database_mcp",
            "name": "query_enterprise_db",
            "description": "Truy vấn DB nội bộ read-only",
            "read_only": True,
            "inputSchema": {"type": "object", "properties": {"sql_query": {"type": "string"}}, "required": ["sql_query"]},
        }
    ]

    prompt_step1 = AgentOrchestrator.build_step_prompt(
        AgentLoopState(step=1, context=full_context, plan=["P1"], task="T1", pretask_result=None, tool_list=tools, status="planning")
    )
    for sensitive in (tenant_uuid, user_uuid, dept_uuid, connector_uuid, secret_url, "allowed_departments", "attached_mcp_servers"):
        assert sensitive not in prompt_step1
    assert '"query": "Kiểm tra bảng hợp đồng"' in prompt_step1
    assert '"effort": "high"' in prompt_step1
    assert '"external_db_attached": true' in prompt_step1

    prompt_step2 = AgentOrchestrator.build_step_prompt(
        AgentLoopState(step=2, context=full_context, plan=["P1"], task="T2", pretask_result="<observation>ok</observation>", tool_list=tools, status="planning")
    )
    for sensitive in (tenant_uuid, user_uuid, dept_uuid, connector_uuid, secret_url):
        assert sensitive not in prompt_step2
    assert '"effort"' not in prompt_step2
    assert '"max_steps"' not in prompt_step2
    assert '"query": "Kiểm tra bảng hợp đồng"' in prompt_step2


@pytest.mark.asyncio
async def test_gemma_agent_loop_omits_response_mime_type_and_recovers_from_400(monkeypatch):
    """Model Gemma không gửi responseMimeType='application/json' và tự hạ cấp nếu gặp HTTP 400."""
    monkeypatch.setattr(settings, "LLM_PROVIDER", "google")
    monkeypatch.setattr(settings, "LLM_MODEL", "gemma-4-26b-a4b-it")
    monkeypatch.setattr(settings, "LLM_API_URL", "https://generativelanguage.googleapis.com")
    monkeypatch.setattr(settings, "LLM_API_KEY", "test-key")

    seen_payloads = []

    async def mock_gemma_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        seen_payloads.append(body)
        if "systemInstruction" in body:
            return httpx.Response(
                400,
                json={"error": {"message": "Developer instruction is not enabled for models/gemma"}},
            )
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": '```json\n{"plan": ["P1"], "task": "Done", "action": "final_answer", "tool_calls": [], "answer": "OK Gemma"}\n```'
                                }
                            ]
                        }
                    }
                ]
            },
        )

    transport = httpx.MockTransport(mock_gemma_handler)
    req = AgentQueryRequest(query="Kiểm tra agent", mode="real", effort="fast")
    state = AgentLoopState(
        step=1,
        context={"query": "Kiểm tra agent"},
        plan=["P1"],
        task="T1",
        pretask_result=None,
        tool_list=[],
        status="planning",
    )
    decision, _ = await AgentOrchestrator._reason_step(
        state=state,
        request=req,
        tenant_id=str(uuid.uuid4()),
        rpm_limit=30,
        tpm_limit=16000,
        llm_transport=transport,
    )
    assert decision["action"] == "final_answer"
    assert decision["answer"] == "OK Gemma"
    assert "responseMimeType" not in seen_payloads[0].get("generationConfig", {})
    assert len(seen_payloads) == 2
    assert "systemInstruction" not in seen_payloads[1]


@pytest.mark.asyncio
async def test_agent_loop_multi_model_fallback_gemini_to_gemma(monkeypatch):
    """Khi model chính gặp 429, Agent Loop tự fallback sang model kế tiếp và chỉnh payload Gemma."""
    monkeypatch.setattr(settings, "LLM_PROVIDER", "google")
    monkeypatch.setattr(settings, "LLM_MODEL", "gemini-3.5-flash-lite, gemma-4-26b-a4b-it")
    monkeypatch.setattr(settings, "LLM_API_URL", "https://generativelanguage.googleapis.com")
    monkeypatch.setattr(settings, "LLM_API_KEY", "test-key")

    called_urls = []
    seen_payloads = []

    async def mock_fallback_handler(request: httpx.Request) -> httpx.Response:
        called_urls.append(str(request.url))
        seen_payloads.append(json.loads(request.content.decode("utf-8")))
        if "gemini-3.5-flash-lite" in str(request.url):
            return httpx.Response(429, json={"error": {"message": "Quota exceeded"}})
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": '{"plan": ["Done"], "task": "Done", "action": "final_answer", "tool_calls": [], "answer": "Fallback OK"}'
                                }
                            ]
                        }
                    }
                ]
            },
        )

    transport = httpx.MockTransport(mock_fallback_handler)
    req = AgentQueryRequest(query="Kiểm tra fallback", mode="real", effort="fast")
    state = AgentLoopState(
        step=1,
        context={"query": "Kiểm tra fallback"},
        plan=["P1"],
        task="T1",
        pretask_result=None,
        tool_list=[],
        status="planning",
    )
    decision, _ = await AgentOrchestrator._reason_step(
        state=state,
        request=req,
        tenant_id=str(uuid.uuid4()),
        rpm_limit=30,
        tpm_limit=16000,
        llm_transport=transport,
    )
    assert decision["answer"] == "Fallback OK"
    assert any("gemini-3.5-flash-lite" in u for u in called_urls)
    assert any("gemma-4-26b-a4b-it" in u for u in called_urls)
    assert seen_payloads[0]["generationConfig"].get("responseMimeType") == "application/json"
    assert "responseMimeType" not in seen_payloads[-1].get("generationConfig", {})


@pytest.mark.asyncio
async def test_unified_chat_agent_turns_are_saved_in_history(client: AsyncClient):
    """Lượt hỏi đáp Agent Loop qua /chat/query và /chat/stream (effort=high) phải lưu vào /chat/history."""
    token = await _register_token(client, "agent_history@example.com", "agent-history")
    headers = {"Authorization": f"Bearer {token}"}
    session_id = str(uuid.uuid4())

    q_resp = await client.post(
        "/api/v1/chat/query",
        headers=headers,
        json={"query": "Hỏi Agent query", "mode": "mock", "effort": "high", "session_id": session_id},
    )
    assert q_resp.status_code == 200
    assert q_resp.json()["session_id"] == session_id

    s_resp = await client.post(
        "/api/v1/chat/stream",
        headers=headers,
        json={"query": "Hỏi Agent stream", "mode": "mock", "effort": "high", "session_id": session_id},
    )
    assert s_resp.status_code == 200
    assert "event: done" in s_resp.text

    hist_resp = await client.get(f"/api/v1/chat/history?session_id={session_id}", headers=headers)
    assert hist_resp.status_code == 200
    turns = hist_resp.json()["turns"]
    queries = {t["query"] for t in turns}
    assert "Hỏi Agent query" in queries
    assert "Hỏi Agent stream" in queries


@pytest.mark.asyncio
async def test_mcp_get_document_context_resolves_title_fallback(client: AsyncClient):
    """Tool get_document_context hỗ trợ tìm theo tên tài liệu nếu LLM không truyền UUID."""
    token = await _register_token(client, "mcp_title_lookup@example.com", "mcp-title-lookup")
    headers = {"Authorization": f"Bearer {token}"}

    up_resp = await client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("ekp-guide.txt", b"Enterprise AI Knowledge Platform dung FastAPI va Rust.", "text/plain")},
        data={"title": "EKP-doc (1)"},
    )
    assert up_resp.status_code == 201

    rpc_resp = await client.post(
        "/api/v1/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {
                "name": "get_document_context",
                "arguments": {"document_id": "EKP-doc (1)"},
            },
        },
    )
    assert rpc_resp.status_code == 200
    body = rpc_resp.json()
    assert "error" not in body
    text_out = body["result"]["content"][0]["text"]
    assert "Enterprise AI Knowledge Platform" in text_out
