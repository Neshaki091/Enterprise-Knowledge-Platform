"""
MÔ TẢ KIẾN TRÚC:
API Endpoints cho AI Agent Loop & Kết nối Link MCP Server ngoài:
- POST   /api/v1/agent/mcp-servers           : Gắn & lưu link MCP Server ngoài cho Tenant (mã hóa AES-256-GCM + SSRF Guard).
- GET    /api/v1/agent/mcp-servers           : Liệt kê các link MCP Server đã gắn cho Tenant (ẩn token gốc).
- POST   /api/v1/agent/mcp-servers/{id}/ping : Kiểm tra kết nối & khám phá danh sách tool từ link MCP đã lưu.
- DELETE /api/v1/agent/mcp-servers/{id}      : Xóa link MCP Server khỏi Tenant.
- POST   /api/v1/agent/probe-url             : Kiểm tra nhanh (`initialize` + `tools/list`) một link MCP vừa dán.
- POST   /api/v1/agent/approve-write         : Cấp `write_approval_token` dùng một lần (HMAC/JWT + args_sha256).
- POST   /api/v1/agent/query                 : Chạy AI Agent Loop (trả về JSON đầy đủ trace từng bước).
- POST   /api/v1/agent/stream                : Stream SSE (`agent_step`, `tool_call`, `tool_result`, `token`, `done`).
"""

import asyncio
import json
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.mcp_client import MCPClient, wrap_untrusted_observation
from app.agent.orchestrator import AgentOrchestrator
from app.core import rls
from app.core.config import settings
from app.core.context import TenantContext, get_current_tenant_context
from app.core.database import AsyncSessionLocal, get_db
from app.schemas.agent import (
    AgentQueryRequest,
    AgentQueryResponse,
    AgentWriteApprovalRequest,
    AgentWriteApprovalResponse,
    ExternalMCPProbeRequest,
    ExternalMCPProbeResponse,
    ExternalMCPServerCreate,
    ExternalMCPServerResponse,
)
from app.schemas.google_integration import (
    AgentExecuteApprovedToolRequest,
    AgentExecuteApprovedToolResponse,
)
from app.services.chat_history_service import ChatHistoryService
from app.services.external_mcp_service import ExternalMCPService
from app.services.google_oauth_service import GoogleOAuthService
from app.services.telemetry_service import TelemetryService

router = APIRouter()

_MAX_INFLIGHT_AGENTS: int = 8
_inflight_agents: int = 0
_inflight_lock = asyncio.Lock()


async def _acquire_agent_slot() -> None:
    """Chặn quá tải đồng thời trên worker duy nhất (trả nhanh 429 thay vì làm nghẽn hệ thống)."""
    global _inflight_agents
    async with _inflight_lock:
        if _inflight_agents >= _MAX_INFLIGHT_AGENTS:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="AI Agent đang xử lý tối đa luồng đồng thời. Vui lòng thử lại sau giây lát.",
                headers={"Retry-After": "2"},
            )
        _inflight_agents += 1


async def _release_agent_slot() -> None:
    global _inflight_agents
    async with _inflight_lock:
        _inflight_agents = max(0, _inflight_agents - 1)


def _require_tenant_admin(context: TenantContext) -> None:
    if not context.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản trị viên Doanh nghiệp (Tenant Admin/Owner) mới được lưu hoặc xóa MCP Server cho toàn Tenant.",
        )


@router.post(
    "/mcp-servers",
    response_model=ExternalMCPServerResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Gắn và lưu link MCP Server ngoài cho Tenant",
)
async def create_external_mcp_server(
    data: ExternalMCPServerCreate,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> ExternalMCPServerResponse:
    """Kiểm tra SSRF, mã hóa token AES-256-GCM và lưu link MCP Server theo Tenant."""
    _require_tenant_admin(context)
    row = await ExternalMCPService.create_server(db, context.tenant_id, context.user_id, data)
    return ExternalMCPServerResponse.model_validate(row)


@router.get(
    "/mcp-servers",
    response_model=List[ExternalMCPServerResponse],
    summary="Liệt kê các link MCP Server ngoài đã gắn của Tenant",
)
async def list_external_mcp_servers(
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> List[ExternalMCPServerResponse]:
    """Liệt kê tất cả MCP Server links đang bật của Tenant (ẩn token gốc)."""
    rows = await ExternalMCPService.list_servers(db, context.tenant_id)
    return [ExternalMCPServerResponse.model_validate(r) for r in rows]


@router.post(
    "/mcp-servers/{server_id}/ping",
    response_model=ExternalMCPProbeResponse,
    summary="Kiểm tra kết nối & khám phá tools của một MCP Server đã lưu",
)
async def ping_saved_mcp_server(
    server_id: uuid.UUID,
    tenant_secret: Optional[str] = None,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> ExternalMCPProbeResponse:
    """Thực hiện JSON-RPC `initialize` + `tools/list` tới MCP Server đã gắn."""
    row = await ExternalMCPService.get_server(db, context.tenant_id, server_id)
    token = ExternalMCPService.decrypt_token(row, tenant_secret=tenant_secret)
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        await db.close()
    res = await MCPClient.probe_remote_server(row.server_url, auth_token=token)
    return ExternalMCPProbeResponse(**res)


@router.delete(
    "/mcp-servers/{server_id}",
    status_code=status.HTTP_200_OK,
    summary="Xóa link MCP Server ngoài khỏi Tenant",
)
async def delete_external_mcp_server(
    server_id: uuid.UUID,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
):
    _require_tenant_admin(context)
    await ExternalMCPService.delete_server(db, context.tenant_id, server_id)
    return {"deleted": True, "server_id": str(server_id)}


@router.post(
    "/probe-url",
    response_model=ExternalMCPProbeResponse,
    summary="Kiểm tra nhanh (`initialize` + `tools/list`) một link MCP Server trước khi gắn",
)
async def probe_external_mcp_url(
    data: ExternalMCPProbeRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> ExternalMCPProbeResponse:
    """Thử bắt tay JSON-RPC tới URL người dùng dán vào (qua SSRF Guard)."""
    _ = context
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        await db.close()
    res = await MCPClient.probe_remote_server(data.server_url, auth_token=data.auth_token)
    return ExternalMCPProbeResponse(**res)


@router.post(
    "/approve-write",
    response_model=AgentWriteApprovalResponse,
    summary="Cấp token dùng một lần (Human-in-the-Loop) cho một MCP tool ghi",
)
async def approve_write_tool(
    request: AgentWriteApprovalRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> AgentWriteApprovalResponse:
    """
    Cấp JWT ngắn hạn dùng một lần xác nhận người dùng đồng ý cho Agent gọi tool ghi cụ thể:
    - Với `google_mcp`: Mọi nhân viên hợp lệ đều được tự duyệt ghi lên tài khoản Google cá nhân
      của chính họ (nếu Tenant không bật chế độ Read-Only).
    - Với mọi server khác (`database_mcp`, `github_mcp`, external MCP): bắt buộc Tenant Admin.
    """
    if request.server == "google_mcp":
        allowed, reason = await GoogleOAuthService.can_user_self_approve_google_write(db, context)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=reason,
            )
    else:
        _require_tenant_admin(context)
    token = MCPClient.create_write_approval_token(
        tenant_id=str(context.tenant_id),
        user_id=str(context.user_id),
        server=request.server,
        tool_name=request.tool_name,
        arguments=request.arguments,
        expires_minutes=request.expires_minutes,
    )
    return AgentWriteApprovalResponse(
        approval_token=token,
        server=request.server,
        tool_name=request.tool_name,
        expires_minutes=request.expires_minutes,
    )


@router.post(
    "/execute-approved-tool",
    response_model=AgentExecuteApprovedToolResponse,
    summary="Thực thi tất định 1 tool ghi đã được duyệt HITL (0 LLM call)",
)
async def execute_approved_tool(
    request: AgentExecuteApprovedToolRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> AgentExecuteApprovedToolResponse:
    """
    Thực thi trực tiếp tool ghi bằng `write_approval_token` dùng một lần (khớp `args_sha256`).
    Không gọi lại Cloud LLM nên tiết kiệm 100% RPM/TPM và ngăn model tự ý đổi tham số sau khi duyệt.
    """
    from app.agent.mcp_client import is_read_only_tool

    if is_read_only_tool(request.tool_name):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Endpoint execute-approved-tool chỉ áp dụng cho thao tác ghi cần xác nhận HITL.",
        )

    google_runtime = None
    attached_servers = []
    if request.server == "google_mcp":
        allowed, reason = await GoogleOAuthService.can_user_self_approve_google_write(db, context)
        if not allowed:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=reason)
        google_runtime = await GoogleOAuthService.prepare_agent_runtime(
            db,
            context,
            query="",
            google_workspace_mode="on",
            require_active=True,
        )
        if not google_runtime:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Không thể xác thực phiên Google OAuth cá nhân; vui lòng kết nối lại.",
            )
    else:
        _require_tenant_admin(context)
        attached_servers = await AgentOrchestrator._resolve_attached_servers(
            db=db,
            context=context,
            request=AgentQueryRequest(
                query="execute-approved-tool",
                mcp_servers=request.mcp_servers,
                mcp_server_ids=request.mcp_server_ids,
                github_pat=request.github_pat,
                github_repo=request.github_repo,
                db_connector_id=request.db_connector_id,
                db_jwt=request.db_jwt,
                tenant_secret=request.tenant_secret,
            ),
        )

    is_postgres = db.bind is not None and db.bind.dialect.name == "postgresql"
    if is_postgres and request.server != "database_mcp":
        await db.close()

    res = await MCPClient.call_tool(
        server=request.server,
        tool_name=request.tool_name,
        arguments=request.arguments,
        db=db,
        context=context,
        attached_servers=attached_servers,
        write_approval_token=request.write_approval_token,
        github_pat=request.github_pat,
        github_repo=request.github_repo,
        db_connector_id=str(request.db_connector_id) if request.db_connector_id else None,
        db_jwt=request.db_jwt,
        tenant_secret=request.tenant_secret,
        google_runtime=google_runtime,
    )
    if res.get("blocked"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=res.get("raw_text") or "Token duyệt HITL không hợp lệ, hết hạn hoặc sai tham số.",
        )

    raw_text = str(res.get("raw_text") or "")
    ok_flag = bool(res.get("ok"))
    obs = str(res.get("observation") or wrap_untrusted_observation(f"{request.server}:{request.tool_name}", raw_text))

    # Zero-PII Telemetry: tuyệt đối không ghi google_email, tiêu đề file/mail hay arguments vào telemetry_logs.
    if is_postgres:
        tenant_tok = rls.current_tenant_id.set(str(context.tenant_id))
        user_tok = rls.current_user_id.set(str(context.user_id))
        bypass_tok = rls.rls_bypass.set(False)
        try:
            async with AsyncSessionLocal() as log_db:
                await TelemetryService.record_event(
                    log_db,
                    event_type="mcp_write_executed",
                    tenant_id=context.tenant_id,
                    user_id=context.user_id,
                    status_code=200 if ok_flag else 400,
                    details={"server": request.server, "tool_name": request.tool_name, "ok": ok_flag},
                    persist=True,
                )
                if (
                    settings.CHAT_HISTORY_ENABLED
                    and request.session_id
                    and not request.ephemeral_privacy
                    and raw_text.strip()
                ):
                    await ChatHistoryService.record_turn(
                        log_db,
                        tenant_id=context.tenant_id,
                        user_id=context.user_id,
                        session_id=request.session_id,
                        query=f"[Xác nhận HITL] {request.tool_name}",
                        answer=raw_text,
                        llm_context=None,
                        mode="agent_hitl",
                        is_private_context=(request.server == "google_mcp"),
                    )
                await log_db.commit()
        finally:
            rls.rls_bypass.reset(bypass_tok)
            rls.current_user_id.reset(user_tok)
            rls.current_tenant_id.reset(tenant_tok)
    else:
        await TelemetryService.record_event(
            db,
            event_type="mcp_write_executed",
            tenant_id=context.tenant_id,
            user_id=context.user_id,
            status_code=200 if ok_flag else 400,
            details={"server": request.server, "tool_name": request.tool_name, "ok": ok_flag},
            persist=True,
        )
        if (
            settings.CHAT_HISTORY_ENABLED
            and request.session_id
            and not request.ephemeral_privacy
            and raw_text.strip()
        ):
            await ChatHistoryService.record_turn(
                db,
                tenant_id=context.tenant_id,
                user_id=context.user_id,
                session_id=request.session_id,
                query=f"[Xác nhận HITL] {request.tool_name}",
                answer=raw_text,
                llm_context=None,
                mode="agent_hitl",
                is_private_context=(request.server == "google_mcp"),
            )
        await db.commit()

    return AgentExecuteApprovedToolResponse(
        ok=ok_flag,
        server=request.server,
        tool_name=request.tool_name,
        raw_text=raw_text,
        observation=obs,
        result_data=dict(res.get("data") or {}),
    )


@router.post(
    "/query",
    response_model=AgentQueryResponse,
    summary="Chạy AI Agent Loop đa nguồn qua các link MCP do user gắn",
)
async def agent_query(
    request: AgentQueryRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> AgentQueryResponse:
    """Thực thi AI Agent Loop có giới hạn bước và trả về kết quả kèm toàn bộ trace."""
    await _acquire_agent_slot()
    try:
        return await AgentOrchestrator.run(request=request, db=db, context=context)
    finally:
        await _release_agent_slot()


@router.post(
    "/stream",
    summary="Stream SSE từng vòng lặp Agent (`context`, `plan`, `task`, `pretask_result`, `tool_list`, `status`)",
)
async def agent_stream(
    raw_request: Request,
    request: AgentQueryRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Stream SSE các sự kiện Agent Loop theo thời gian thực."""
    await _acquire_agent_slot()

    async def event_generator():
        try:
            async for evt in AgentOrchestrator.run_stream(
                request=request,
                db=db,
                context=context,
                is_disconnected=raw_request.is_disconnected,
            ):
                event_name = evt["event"]
                payload = json.dumps(evt["data"], ensure_ascii=False)
                yield f"event: {event_name}\ndata: {payload}\n\n"
        except HTTPException as exc:
            err_payload = json.dumps(
                {"status_code": exc.status_code, "detail": exc.detail},
                ensure_ascii=False,
            )
            yield f"event: error\ndata: {err_payload}\n\n"
        finally:
            await _release_agent_slot()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
