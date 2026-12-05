"""
MÔ TẢ KIẾN TRÚC:
Router Endpoints cho Hỏi đáp Tri thức RAG (Chat Endpoints).
Được bảo vệ bởi TenantContext (SEC-004), Rate Limiting (Token Bucket), và Grounding Rules (SEC-006).
"""

import json
import logging
import uuid
import zlib
from datetime import datetime, timezone
from typing import AsyncGenerator, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from app.agent.orchestrator import AgentOrchestrator
from app.api.v1.endpoints.agent import _acquire_agent_slot, _release_agent_slot
from app.core.config import settings
from app.core.database import get_db
from app.core.context import get_current_tenant_context, TenantContext
from app.models.feedback import ChatFeedback
from app.models.chat_history import ChatTurn
from app.schemas.agent import AgentQueryRequest
from app.schemas.chat import (
    ChatAttachmentListResponse,
    ChatAttachmentResponse,
    ChatQueryRequest,
    ChatQueryResponse,
    ChatFeedbackCreate,
    ChatFeedbackResponse,
    ChatHistoryResponse,
    ChatRollbackRequest,
    ChatRollbackResponse,
)
from app.services.chat_service import ChatService
from app.services.streaming_service import StreamingChatService
from app.services.chat_history_service import ChatHistoryService
from app.services.chat_attachment_service import ChatAttachmentService
from app.services.telemetry_service import TelemetryService

router = APIRouter()
logger = logging.getLogger(__name__)


@router.post(
    "/query",
    response_model=ChatQueryResponse,
    status_code=status.HTTP_200_OK,
    summary="Hỏi đáp tri thức doanh nghiệp qua RAG với Context Filtering và Trích dẫn nguồn"
)
async def query_knowledge_base(
    request: ChatQueryRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db)
):
    """
    Quy trình hỏi đáp hợp nhất (`effort = fast | high`):
    - `fast` (không gắn link MCP ngoài): RAG 1 bước (1 RPM) + Hybrid Search + ContextFilter 3 tầng + SessionMemory.
    - `fast` (có gắn link MCP ngoài) hoặc `high`: ReAct Agent Loop (`<= 2` hoặc `<= 5` bước) kết hợp MCP links & Database MCP.
    """
    use_agent = (
        request.effort == "high"
        or bool(request.mcp_servers)
        or bool(request.mcp_server_ids)
    )
    if not use_agent:
        return await ChatService.process_query(db, context, request)

    await _acquire_agent_slot()
    try:
        agent_req = AgentQueryRequest(
            query=request.query,
            mode="hybrid" if request.mode == "retrieval_only" else request.mode,
            effort=request.effort,
            max_steps=request.max_steps,
            mcp_servers=request.mcp_servers,
            mcp_server_ids=request.mcp_server_ids,
        )
        agent_res = await AgentOrchestrator.run(request=agent_req, db=db, context=context)
        return ChatQueryResponse(
            answer=agent_res.answer,
            query=request.query,
            session_id=request.session_id or uuid.uuid4(),
            retrieved_chunks=[],
            citations=[],
            attachment_sources=[],
            tokens_used=agent_res.tokens_used,
            compression_stats={
                "effort": request.effort,
                "steps_executed": agent_res.steps_executed,
                "agent_status": agent_res.status,
                "trace": [s.model_dump(mode="json") for s in agent_res.trace],
            },
            mode=f"agent_{request.effort}",
        )
    finally:
        await _release_agent_slot()


@router.post(
    "/stream",
    summary="Truyền luồng SSE hợp nhất (RAG 1 bước Fast hoặc Agent Loop MCP Fast/High)"
)
async def stream_chat_endpoint(
    raw_request: Request,
    request: ChatQueryRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db)
):
    """
    Luồng SSE hợp nhất theo `effort`:
    - `fast` + không gắn MCP ngoài: 1-step deterministic RAG (`1 RPM`, `chunks` -> `citations` -> `token*` -> `done`).
    - `high` hoặc có gắn MCP ngoài: Agent Loop (`agent_step` -> `tool_call` -> `tool_result` -> `token` -> `done`).
    """
    use_agent = (
        request.effort == "high"
        or bool(request.mcp_servers)
        or bool(request.mcp_server_ids)
    )
    if not use_agent:
        reserved_tokens = await StreamingChatService.reserve_quota(db, context, request)
        generator = StreamingChatService.stream_response(
            db,
            context,
            request,
            reserved_tokens=reserved_tokens,
        )
        return StreamingResponse(
            generator,
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no"
            }
        )

    await _acquire_agent_slot()

    async def agent_event_generator():
        try:
            agent_req = AgentQueryRequest(
                query=request.query,
                mode="hybrid" if request.mode == "retrieval_only" else request.mode,
                effort=request.effort,
                max_steps=request.max_steps,
                mcp_servers=request.mcp_servers,
                mcp_server_ids=request.mcp_server_ids,
            )
            async for evt in AgentOrchestrator.run_stream(
                request=agent_req,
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
        agent_event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post(
    "/attachments",
    response_model=ChatAttachmentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Đính kèm tài liệu riêng cho phiên chat (ephemeral, chỉ owner đọc được)",
)
async def upload_chat_attachment(
    session_id: uuid.UUID = Form(..., description="ID phiên chat do client giữ"),
    file: UploadFile = File(..., description="File PDF/Word/Excel/TXT"),
    title: Optional[str] = Form(None),
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
):
    """
    File chỉ thuộc tenant + user + session hiện tại; không ghi FAISS, không vào Knowledge Hub,
    tự hết hạn sau CHAT_ATTACHMENT_TTL_HOURS. Người khác (kể cả admin tenant) không đọc được
    qua API attachment.
    """
    # Acquire TRƯỚC khi đọc bytes: 10 request 8 MB không cùng nằm trong RAM.
    # Nếu vượt trần, request xếp hàng thay vì làm OOM backend 350 MB.
    await ChatAttachmentService.acquire_upload_slot()
    try:
        max_bytes = int(settings.CHAT_ATTACHMENT_MAX_SIZE_BYTES)
        file_bytes = await file.read(max_bytes + 1)
        if not file_bytes:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Tập tin đính kèm rỗng")
        if len(file_bytes) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Tập tin đính kèm vượt quá giới hạn {max_bytes // (1024 * 1024)} MB của chat.",
            )

        attachment = await ChatAttachmentService.ingest(
            db,
            tenant_id=context.tenant_id,
            user_id=context.user_id,
            session_id=session_id,
            file_name=file.filename or "unknown_file",
            file_bytes=file_bytes,
            content_type=file.content_type,
            title=title,
        )
        await TelemetryService.record_event(
            db,
            event_type="chat_attachment_upload",
            tenant_id=context.tenant_id,
            user_id=context.user_id,
            status_code=201,
            input_tokens=attachment.token_count,
            details={
                "session_id": str(session_id),
                "file_type": attachment.file_type,
                "file_size_bytes": attachment.file_size_bytes,
                "chunk_count": attachment.chunk_count,
            },
            persist=True,
        )
        await db.commit()
        return attachment
    finally:
        ChatAttachmentService.release_upload_slot()


@router.get(
    "/attachments",
    response_model=ChatAttachmentListResponse,
    summary="Liệt kê tài liệu đính kèm còn hạn của phiên chat hiện tại",
)
async def list_chat_attachments(
    session_id: uuid.UUID = Query(...),
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
):
    """Chỉ trả metadata của chính user trong đúng session; không trả nội dung/embedding."""
    attachments = await ChatAttachmentService.list_active(
        db,
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        session_id=session_id,
    )
    return ChatAttachmentListResponse(total=len(attachments), attachments=attachments)


@router.delete(
    "/attachments/{attachment_id}",
    status_code=status.HTTP_200_OK,
    summary="Xoá tài liệu đính kèm của chính mình",
)
async def delete_chat_attachment(
    attachment_id: uuid.UUID,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
):
    """Chỉ owner mới xoá được; xoá cascade toàn bộ chunk + embedding."""
    deleted = await ChatAttachmentService.delete_owned(
        db,
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        attachment_id=attachment_id,
    )
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy tài liệu đính kèm của bạn.",
        )
    await TelemetryService.record_event(
        db,
        event_type="chat_attachment_delete",
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        status_code=200,
        details={"attachment_id": str(attachment_id)},
        persist=True,
    )
    await db.commit()
    return {"deleted": True, "attachment_id": str(attachment_id)}


@router.get(
    "/export",
    summary="Xuất JSONL.GZ các lượt chat của tenant theo tháng để chấm RAGAS bên ngoài",
)
async def export_chat_traces(
    month: str = Query(..., pattern=r"^\d{4}-\d{2}$", description="Tháng UTC, định dạng YYYY-MM"),
    include_mock: bool = Query(
        False,
        description="Bao gồm lượt mock/retrieval_only; mặc định loại bỏ để RAGAS chỉ chấm câu trả lời thật.",
    ),
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
):
    """
    Chỉ OWNER/ADMIN (hoặc superuser) được xuất dữ liệu của tenant hiện tại.

    Endpoint chỉ trả dữ liệu thô (query/answer/context/chunk IDs); không gọi RAGAS.
    Stream được nén gzip ngay trong lúc đọc DB để giảm băng thông tải về (egress VPS).
    File chứa nội dung hội thoại nên response được đánh dấu attachment + no-store.
    """
    if not context.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ OWNER/ADMIN được xuất dữ liệu hội thoại.",
        )

    try:
        start = datetime.strptime(month, "%Y-%m").replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tháng không hợp lệ; dùng định dạng YYYY-MM.",
        ) from exc
    end = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)

    await TelemetryService.record_event(
        db,
        event_type="ragas_export",
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        status_code=200,
        details={"month": month, "include_mock": include_mock, "compression": "gzip"},
        persist=True,
    )
    await db.commit()

    async def generate_gzip() -> AsyncGenerator[bytes, None]:
        # zlib wbits=31 xuất định dạng gzip; nén từng batch để không nạp cả tháng vào RAM.
        compressor = zlib.compressobj(6, zlib.DEFLATED, wbits=31)
        offset = 0
        while True:
            batch = await ChatHistoryService.list_export_batch(
                db,
                tenant_id=context.tenant_id,
                start=start,
                end=end,
                offset=offset,
                include_mock=include_mock,
            )
            if not batch:
                break
            payload = "".join(
                json.dumps(ChatHistoryService.to_ragas_record(turn), ensure_ascii=False) + "\n"
                for turn in batch
            )
            chunk = compressor.compress(payload.encode("utf-8"))
            if chunk:
                yield chunk
            if len(batch) < 200:
                break
            offset += len(batch)
        tail = compressor.flush()
        if tail:
            yield tail

    filename = f"ragas_{context.tenant_id}_{month}.jsonl.gz"
    return StreamingResponse(
        generate_gzip(),
        media_type="application/gzip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Accel-Buffering": "no",
        },
    )


@router.get(
    "/history",
    response_model=ChatHistoryResponse,
    summary="Lịch sử các lượt hỏi-đáp của chính người dùng (phục vụ kiểm tra và RAGAS)",
)
async def get_chat_history(
    limit: int = Query(50, ge=1, le=200),
    session_id: Optional[uuid.UUID] = None,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
):
    """Trả các lượt gần nhất của user hiện tại; RLS tenant vẫn được áp ở tầng DB."""
    turns = await ChatHistoryService.list_turns(
        db,
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        session_id=session_id,
        limit=limit,
    )
    return ChatHistoryResponse(total=len(turns), turns=turns)


@router.post(
    "/rollback",
    response_model=ChatRollbackResponse,
    summary="Hoàn tác lượt hỏi-đáp gần nhất trong phiên chat hiện tại",
)
async def rollback_last_turn(
    request: ChatRollbackRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
):
    """
    Xoá lượt gần nhất của chính người dùng trong phiên.

    Lượt bị xoá cũng biến mất khỏi session memory và dataset RAGAS.
    Chỉ thao tác trên dữ liệu của user hiện tại; RLS vẫn là lớp bảo vệ thứ hai.
    """
    turn_id = await ChatHistoryService.delete_latest_turn(
        db,
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        session_id=request.session_id,
    )
    await TelemetryService.record_event(
        db,
        event_type="chat_rollback",
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        status_code=200,
        details={
            "session_id": str(request.session_id),
            "turn_id": str(turn_id) if turn_id else None,
            "deleted": turn_id is not None,
        },
        persist=True,
    )
    await db.commit()
    return ChatRollbackResponse(deleted=turn_id is not None, turn_id=turn_id)


@router.post(
    "/feedback",
    response_model=ChatFeedbackResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Gửi đánh giá chất lượng câu trả lời của AI (Thumbs Up / Thumbs Down)"
)
async def submit_feedback(
    data: ChatFeedbackCreate,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db)
):
    """Lưu phản hồi đánh giá kèm lý do để đo lường độ chính xác và cải tiến hệ thống."""
    # Gắn rating vào lượt chat gần nhất khớp query/answer để dataset RAGAS có nhãn feedback.
    # Best-effort: lỗi trace không được làm hỏng việc gửi feedback.
    try:
        latest_turn_id = (
            select(ChatTurn.id)
            .where(
                ChatTurn.tenant_id == context.tenant_id,
                ChatTurn.user_id == context.user_id,
                ChatTurn.query == data.query,
                func.trim(ChatTurn.answer) == data.answer.strip(),
            )
            .order_by(ChatTurn.created_at.desc())
            .limit(1)
            .scalar_subquery()
        )
        async with db.begin_nested():
            await db.execute(
                update(ChatTurn)
                .where(ChatTurn.id == latest_turn_id)
                .values(feedback_rating=data.rating)
            )
    except SQLAlchemyError as exc:
        logger.warning("Không cập nhật được feedback_rating cho chat_turns: %s", exc)

    feedback = ChatFeedback(
        tenant_id=context.tenant_id,
        user_id=context.user_id,
        query=data.query,
        answer=data.answer,
        rating=data.rating,
        comment=data.comment
    )
    db.add(feedback)
    await db.commit()
    await db.refresh(feedback)
    return feedback
