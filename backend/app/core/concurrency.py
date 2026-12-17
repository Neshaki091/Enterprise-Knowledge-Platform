"""
MÔ TẢ KIẾN TRÚC:
Module kiểm soát đồng thời (Bulkhead & Backpressure) dùng chung cho các endpoint
trên một async worker e2-micro (350 MB RAM container cap).

Mục tiêu:
1. `InflightGate`: từ chối nhanh bằng HTTP 429 (`Retry-After`) ngay trong RAM TRƯỚC
   khi FastAPI chạy `Depends(get_db)` / `Depends(get_current_tenant_context)`, tránh
   hàng chục request xếp hàng làm cạn Connection Pool hoặc OOM container.
2. `CpuConcurrencyLimiter`: giới hạn số tác vụ CPU-bound chạy song song trong threadpool
   (như Bcrypt verify/hash) để tránh bão thread và giữ phản hồi ổn định trên 2 vCPU.
"""

import asyncio
from functools import partial
from typing import Any, AsyncGenerator, Callable, Dict, Tuple, TypeVar
from weakref import WeakKeyDictionary
from fastapi import HTTPException, status

T = TypeVar("T")


class InflightSlot:
    """Thẻ giữ chỗ một lượt thực thi đồng thời, hỗ trợ bàn giao cho SSE stream."""

    def __init__(self, gate: "InflightGate") -> None:
        """Khởi tạo slot gắn với `InflightGate` sở hữu."""
        self._gate = gate
        self._handed_off = False
        self._released = False

    def handoff(self) -> None:
        """Chuyển quyền giải phóng slot từ FastAPI dependency sang StreamingResponse."""
        self._handed_off = True

    async def release(self) -> None:
        """Trả slot về gate đúng một lần (idempotent)."""
        if self._released:
            return
        self._released = True
        await self._gate.release()

    async def release_if_unhanded(self) -> None:
        """Chỉ trả slot khi chưa được bàn giao cho async generator của SSE."""
        if not self._handed_off:
            await self.release()


class InflightGate:
    """Cổng giới hạn số yêu cầu đang xử lý đồng thời (non-blocking fail-fast 429)."""

    def __init__(self, max_inflight: int, detail: str, retry_after: int = 2) -> None:
        """Khởi tạo gate với ngưỡng tối đa, thông điệp 429 và header Retry-After."""
        self.max_inflight = max(1, int(max_inflight))
        self.detail = detail
        self.retry_after = max(1, int(retry_after))
        self._inflight = 0
        self._locks: "WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock]" = WeakKeyDictionary()

    def _get_lock(self) -> asyncio.Lock:
        """Lấy khóa gắn với event loop hiện tại để an toàn giữa nhiều vòng lặp test."""
        loop = asyncio.get_running_loop()
        lock = self._locks.get(loop)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[loop] = lock
        return lock

    @property
    def inflight(self) -> int:
        """Số slot hiện đang được giữ."""
        return self._inflight

    async def acquire(self) -> InflightSlot:
        """Chiếm 1 slot hoặc ném HTTP 429 ngay nếu đã chạm trần đồng thời."""
        async with self._get_lock():
            if self._inflight >= self.max_inflight:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=self.detail,
                    headers={"Retry-After": str(self.retry_after)},
                )
            self._inflight += 1
        return InflightSlot(self)

    async def release(self) -> None:
        """Giải phóng 1 slot về gate một cách an toàn."""
        async with self._get_lock():
            self._inflight = max(0, self._inflight - 1)

    def reset(self) -> None:
        """Đặt lại bộ đếm về 0 (dùng trong test)."""
        self._inflight = 0

    def dependency(self) -> Callable[[], AsyncGenerator[InflightSlot, None]]:
        """Tạo FastAPI dependency chạy trước `get_db` và tự giải phóng ở `finally`."""

        async def _guard() -> AsyncGenerator[InflightSlot, None]:
            slot = await self.acquire()
            try:
                yield slot
            finally:
                await slot.release_if_unhanded()

        return _guard


class CpuConcurrencyLimiter:
    """Giới hạn số luồng worker thread cho tác vụ CPU-bound như Bcrypt."""

    def __init__(self, max_concurrent: int = 4) -> None:
        """Khởi tạo giới hạn số tác vụ chạy song song trong threadpool."""
        self.max_concurrent = max(1, int(max_concurrent))
        self._semaphores: "WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = WeakKeyDictionary()

    def _get_semaphore(self) -> asyncio.Semaphore:
        """Lấy semaphore gắn theo event loop hiện tại."""
        loop = asyncio.get_running_loop()
        sem = self._semaphores.get(loop)
        if sem is None:
            sem = asyncio.Semaphore(self.max_concurrent)
            self._semaphores[loop] = sem
        return sem

    async def run_in_thread(self, func: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        """Chạy hàm đồng bộ trong threadpool dưới giới hạn concurrency CPU."""
        async with self._get_semaphore():
            call: Callable[[], T] = partial(func, *args, **kwargs)
            return await asyncio.to_thread(call)


async def wrap_stream_with_slot(
    generator: AsyncGenerator[str, None],
    slot: InflightSlot,
) -> AsyncGenerator[str, None]:
    """Bọc generator SSE để bảo đảm `InflightSlot` luôn được giải phóng khi kết thúc hoặc hủy kết nối."""
    try:
        async for chunk in generator:
            yield chunk
    finally:
        await slot.release()


search_gate = InflightGate(
    max_inflight=8,
    retry_after=2,
    detail="Hệ thống tìm kiếm đang quá tải, vui lòng thử lại sau.",
)

chat_gate = InflightGate(
    max_inflight=12,
    retry_after=2,
    detail="Hệ thống hỏi đáp đang quá tải, vui lòng thử lại sau.",
)

agent_gate = InflightGate(
    max_inflight=8,
    retry_after=2,
    detail="AI Agent đang xử lý tối đa luồng đồng thời. Vui lòng thử lại sau giây lát.",
)

auth_login_gate = InflightGate(
    max_inflight=16,
    retry_after=2,
    detail="Hệ thống đăng nhập đang quá tải, vui lòng thử lại sau.",
)

auth_bcrypt_limiter = CpuConcurrencyLimiter(max_concurrent=4)
