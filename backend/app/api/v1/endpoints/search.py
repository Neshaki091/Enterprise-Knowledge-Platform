"""
MÔ TẢ KIẾN TRÚC:
Router Endpoints cho Tìm kiếm Lai (Hybrid Search).
Cung cấp endpoint tìm kiếm tri thức nội bộ được bảo vệ bởi TenantContext (SEC-003, SEC-004).
"""

import asyncio
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.context import get_current_tenant_context, TenantContext
from app.core.access import ensure_department_allowed
from app.schemas.search import SearchRequest, SearchResponse
from app.services.search_service import SearchService

router = APIRouter()

# Giới hạn số phiên hybrid search xử lý đồng thời trên 1 worker e2-micro;
# từ chối nhanh bằng HTTP 429 thay vì xếp hàng 40-60 VU gây nghẽn DB pool / 500.
_MAX_INFLIGHT_SEARCHES = 8
_inflight_searches = 0
_search_gate_lock = asyncio.Lock()


@router.post(
    "/hybrid",
    response_model=SearchResponse,
    status_code=status.HTTP_200_OK,
    summary="Tìm kiếm lai kết hợp FAISS mmap và PostgreSQL FTS qua RRF"
)
async def search_hybrid(
    request: SearchRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db)
):
    """
    Tìm kiếm tri thức đa phương thức:
    - Tìm kiếm ngữ nghĩa qua vector 1024 chiều trên FAISS mmap index.
    - Tìm kiếm từ khóa chính xác qua FTS.
    - Hợp nhất kết quả bằng Reciprocal Rank Fusion (k=60).
    - Trả về Parent Chunk giàu ngữ cảnh cho LLM.
    """
    scope = ensure_department_allowed(context, request.department_id)
    global _inflight_searches
    async with _search_gate_lock:
        if _inflight_searches >= _MAX_INFLIGHT_SEARCHES:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Hệ thống tìm kiếm đang quá tải, vui lòng thử lại sau.",
                headers={"Retry-After": "2"},
            )
        _inflight_searches += 1
    try:
        return await SearchService.hybrid_search(
            db,
            context.tenant_id,
            request,
            allowed_department_ids=scope,
        )
    finally:
        async with _search_gate_lock:
            _inflight_searches = max(0, _inflight_searches - 1)
