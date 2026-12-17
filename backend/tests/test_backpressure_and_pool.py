"""Kiểm thử Backpressure (429 trước get_db), giải phóng DB session trước Bcrypt/I/O và Streaming slot."""

import asyncio
import types
import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.concurrency import (
    agent_gate,
    auth_login_gate,
    chat_gate,
    search_gate,
)
from app.core.context import TenantContext, get_current_tenant_context
from app.core.database import get_db
from app.main import app as fastapi_app
from app.schemas.auth import UserLoginRequest
from app.schemas.chat import ChatQueryRequest
from app.schemas.search import SearchResponse
from app.services.auth_service import AuthService
from app.services.chat_service import ChatService


@pytest.mark.asyncio
async def test_search_overload_returns_429_before_db_dependency():
    """Khi đủ 8 search đồng thời, request thứ 9 phải nhận 429 ngay trước khi gọi get_db/context."""
    db_calls = 0

    async def fail_if_db_called():
        nonlocal db_calls
        db_calls += 1
        yield MagicMock()

    fastapi_app.dependency_overrides[get_db] = fail_if_db_called
    search_gate.reset()
    held = [await search_gate.acquire() for _ in range(search_gate.max_inflight)]
    try:
        async with AsyncClient(transport=ASGITransport(app=fastapi_app), base_url="http://test") as ac:
            resp = await ac.post("/api/v1/search/hybrid", json={"query": "nghỉ phép", "top_k": 3})
        assert resp.status_code == 429
        assert resp.headers.get("retry-after") == "2"
        assert db_calls == 0
    finally:
        for slot in held:
            await slot.release()
        search_gate.reset()
        fastapi_app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_login_overload_returns_429_before_db_dependency():
    """Khi chạm trần auth_login_gate, login quá tải trả 429 trước khi mở DB pool."""
    db_calls = 0

    async def track_db():
        nonlocal db_calls
        db_calls += 1
        yield MagicMock()

    fastapi_app.dependency_overrides[get_db] = track_db
    auth_login_gate.reset()
    held = [await auth_login_gate.acquire() for _ in range(auth_login_gate.max_inflight)]
    try:
        async with AsyncClient(transport=ASGITransport(app=fastapi_app), base_url="http://test") as ac:
            resp = await ac.post(
                "/api/v1/auth/login",
                json={"email": "u@sim.test", "password": "Password123!"},
            )
        assert resp.status_code == 429
        assert resp.headers.get("retry-after") == "2"
        assert db_calls == 0
    finally:
        for slot in held:
            await slot.release()
        auth_login_gate.reset()
        fastapi_app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_chat_stream_holds_slot_until_stream_finishes_and_releases_on_prestream_401():
    """Stream giữ slot trong suốt quá trình phát SSE, và tự trả slot nếu lỗi auth trước stream."""
    chat_gate.reset()
    ctx = TenantContext(
        user_id=uuid.uuid4(),
        tenant_id=uuid.uuid4(),
        role="MEMBER",
        department_id=None,
        email="member@test.local",
        is_superuser=False,
    )

    async def fake_ctx():
        return ctx

    async def fake_db():
        yield MagicMock()

    saw_inflight_during_stream = []

    async def fake_stream(*args, **kwargs):
        saw_inflight_during_stream.append(chat_gate.inflight)
        yield 'data: {"type":"token","data":"hi"}\n\n'
        saw_inflight_during_stream.append(chat_gate.inflight)
        yield 'data: {"type":"done"}\n\n'

    fastapi_app.dependency_overrides[get_current_tenant_context] = fake_ctx
    fastapi_app.dependency_overrides[get_db] = fake_db
    try:
        with patch(
            "app.services.streaming_service.StreamingChatService.reserve_quota",
            new=AsyncMock(return_value=128),
        ), patch(
            "app.services.streaming_service.StreamingChatService.stream_response",
            new=fake_stream,
        ):
            async with AsyncClient(transport=ASGITransport(app=fastapi_app), base_url="http://test") as ac:
                resp = await ac.post(
                    "/api/v1/chat/stream",
                    json={"query": "hello", "effort": "fast", "mode": "mock"},
                )
        assert resp.status_code == 200
        assert saw_inflight_during_stream == [1, 1]
        assert chat_gate.inflight == 0

        # Lỗi 401 trước stream không được làm rò rỉ slot
        fastapi_app.dependency_overrides.pop(get_current_tenant_context, None)
        async with AsyncClient(transport=ASGITransport(app=fastapi_app), base_url="http://test") as ac:
            unauth = await ac.post(
                "/api/v1/chat/stream",
                json={"query": "hello", "effort": "fast", "mode": "mock"},
            )
        assert unauth.status_code in (401, 403)
        assert chat_gate.inflight == 0
    finally:
        chat_gate.reset()
        fastapi_app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_auth_authenticate_closes_postgres_session_before_bcrypt():
    """Trên PostgreSQL, authenticate phải gọi db.close() TRƯỚC verify_password (Bcrypt)."""
    events = []
    fake_user = types.SimpleNamespace(
        id=uuid.uuid4(),
        hashed_password="$2b$12$fakehashvalue",
        is_active=True,
        is_superuser=False,
    )
    fake_membership = types.SimpleNamespace(tenant_id=uuid.uuid4(), role="MEMBER")
    fake_tenant = types.SimpleNamespace(id=fake_membership.tenant_id, is_active=True)

    user_res = MagicMock()
    user_res.scalar_one_or_none.return_value = fake_user
    mem_res = MagicMock()
    mem_res.scalars.return_value.first.return_value = fake_membership
    tenant_res = MagicMock()
    tenant_res.scalar_one_or_none.return_value = fake_tenant

    fake_db = MagicMock()
    fake_db.bind = types.SimpleNamespace(dialect=types.SimpleNamespace(name="postgresql"))
    fake_db.execute = AsyncMock(side_effect=[user_res, mem_res, tenant_res])

    def fake_expunge(obj):
        events.append("expunge")

    async def fake_close():
        events.append("db_close")

    def fake_verify(plain, hashed):
        events.append("bcrypt_verify")
        return True

    fake_db.expunge = fake_expunge
    fake_db.close = fake_close

    with patch("app.services.auth_service.verify_password", side_effect=fake_verify):
        user, t_id, role = await AuthService.authenticate(
            fake_db,
            UserLoginRequest(email="mem@example.com", password="Password123!"),
        )

    assert user.id == fake_user.id
    assert t_id == fake_membership.tenant_id
    assert role == "MEMBER"
    assert events.index("db_close") < events.index("bcrypt_verify")


@pytest.mark.asyncio
async def test_chat_process_query_closes_postgres_session_before_embedding_and_llm():
    """Trên PostgreSQL, ChatService.process_query phải giải phóng DB pool trước Embedding và LLM."""
    events = []
    ctx = TenantContext(
        user_id=uuid.uuid4(),
        tenant_id=uuid.uuid4(),
        role="MEMBER",
        department_id=None,
        email="mem@sim.test",
        is_superuser=False,
    )
    fake_tenant = types.SimpleNamespace(id=ctx.tenant_id, quota_limits=None)

    fake_db = MagicMock()
    fake_db.bind = types.SimpleNamespace(dialect=types.SimpleNamespace(name="postgresql"))
    fake_db.get = AsyncMock(return_value=fake_tenant)

    async def fake_close():
        events.append("db_close")

    async def fake_emb(*args, **kwargs):
        events.append("embedding")
        return MagicMock()

    async def fake_search(*args, **kwargs):
        events.append("search")
        return SearchResponse(query="q", total_found=0, results=[])

    async def fake_llm(*args, **kwargs):
        events.append("llm")
        return ("Không tìm thấy thông tin.", 10)

    fake_db.close = fake_close

    with patch("app.services.chat_service.ChatHistoryService.get_session_memory", new=AsyncMock(return_value="mem")), \
         patch("app.services.chat_service.ChatAttachmentService.has_active", new=AsyncMock(return_value=False)), \
         patch("app.services.chat_service.ChatAttachmentService.search", new=AsyncMock(return_value=[])), \
         patch("app.services.chat_service.ChatAttachmentService.build_context", new=AsyncMock(return_value=("", {}))), \
         patch("app.services.chat_service.quota_manager.acquire", new=AsyncMock(return_value=(True, 0))), \
         patch("app.services.chat_service.quota_manager.reconcile_tokens", new=AsyncMock()), \
         patch("app.services.chat_service.quota_manager.charge_tokens", new=AsyncMock()), \
         patch("app.services.chat_service.EmbeddingService.get_embedding", side_effect=fake_emb), \
         patch("app.services.chat_service.SearchService.hybrid_search", side_effect=fake_search), \
         patch("app.services.chat_service.ContextFilterPipeline.filter_and_compress", return_value=("", {"prompt_input_tokens": 0, "original_tokens": 0, "compressed_tokens": 0, "retained_chunks": 0, "savings_percent": 0.0})), \
         patch("app.services.chat_service.LLMService.generate_answer", side_effect=fake_llm), \
         patch("app.services.chat_service.TelemetryService.record_event", new=AsyncMock()), \
         patch("app.services.chat_service.ChatHistoryService.record_turn", new=AsyncMock()):
        res = await ChatService.process_query(
            fake_db,
            ctx,
            ChatQueryRequest(query="test?", top_k=3, mode="mock"),
        )

    assert "Không tìm thấy thông tin" in res.answer
    # Phải đóng DB trước embedding VÀ đóng lại trước llm
    emb_idx = events.index("embedding")
    search_idx = events.index("search")
    llm_idx = events.index("llm")
    close_indices = [i for i, e in enumerate(events) if e == "db_close"]
    assert any(i < emb_idx for i in close_indices)
    assert any(search_idx < i < llm_idx for i in close_indices)
