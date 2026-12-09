"""
MÔ TẢ KIẾN TRÚC:
Cầu nối nạp module Rust native (`ekp_native`, biên dịch qua PyO3/maturin) với cơ chế
fallback an toàn về Pure Python khi chạy phát triển local chưa build Rust wheel.
"""

import logging
import os
from typing import Any, Optional

logger = logging.getLogger(__name__)

_REQUIRE_NATIVE = os.getenv("EKP_REQUIRE_NATIVE", "false").lower() in ("1", "true", "yes")
_DISABLE_NATIVE = os.getenv("EKP_DISABLE_NATIVE", "false").lower() in ("1", "true", "yes")

ekp_native: Optional[Any] = None

if not _DISABLE_NATIVE:
    try:
        import ekp_native as _native_mod  # type: ignore[import-not-found]

        ekp_native = _native_mod
        logger.info("Đã nạp Rust native extension `ekp_native` (PyO3).")
    except ImportError as exc:
        if _REQUIRE_NATIVE:
            raise RuntimeError(
                "EKP_REQUIRE_NATIVE=true nhưng không tìm thấy Rust extension `ekp_native`."
            ) from exc
        logger.warning(
            "Không tìm thấy `ekp_native`, tạm dùng fallback Pure Python (%s).", exc
        )


def is_native_available() -> bool:
    """Trả về True nếu Rust extension `ekp_native` đang hoạt động."""
    return ekp_native is not None
