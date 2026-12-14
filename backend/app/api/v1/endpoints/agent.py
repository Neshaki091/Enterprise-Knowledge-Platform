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

from app.agent.mcp_client import MCPClient
from app.agent.orchestrator import AgentOrchestrator
from app.core.context import TenantContext, get_current_tenant_context
from app.core.database import get_db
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
from app.services.external_mcp_service import ExternalMCPService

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
) -> AgentWriteApprovalResponse:
    """Cấp JWT ngắn hạn dùng một lần xác nhận người dùng đồng ý cho Agent gọi tool ghi cụ thể."""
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
