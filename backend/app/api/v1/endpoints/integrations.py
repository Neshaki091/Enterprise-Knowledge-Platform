"""
MÔ TẢ KIẾN TRÚC:
API Endpoints cho tích hợp Google Workspace OAuth2 theo từng (tenant_id, user_id):
- GET    /api/v1/integrations/google/status         : Trạng thái kết nối Google cá nhân (mọi nhân viên).
- POST   /api/v1/integrations/google/oauth/start    : Khởi tạo URL consent + PKCE S256 + Signed State JWT.
- POST   /api/v1/integrations/google/oauth/callback : Xác minh State + EKP JWT + PKCE, đổi & mã hóa token.
- DELETE /api/v1/integrations/google/connection     : Thu hồi quyền phía Google và xóa bản ghi DB.
- GET    /api/v1/integrations/google/tenant-config  : Xem chính sách Tenant Google (chỉ Tenant Admin).
- PUT    /api/v1/integrations/google/tenant-config  : Cấu hình chính sách Read-Only/domain/OAuth App công ty (Admin).

Privacy Shield: KHÔNG có bất kỳ API nào cho phép Tenant Admin xem email Google cá nhân,
token hay lịch sử dùng Google của nhân viên khác.
"""

from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import TenantContext, get_current_tenant_context
from app.core.database import get_db
from app.schemas.google_integration import (
    GoogleConnectionStatusResponse,
    GoogleDisconnectResponse,
    GoogleOAuthCallbackRequest,
    GoogleOAuthStartRequest,
    GoogleOAuthStartResponse,
    TenantGoogleOAuthConfigResponse,
    TenantGoogleOAuthConfigUpdate,
)
from app.services.google_oauth_service import GoogleOAuthService

router = APIRouter()


def _require_tenant_admin(context: TenantContext) -> None:
    if not context.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản trị viên Doanh nghiệp (Tenant Admin/Owner) mới được cấu hình chính sách Google Tenant.",
        )


def _extract_request_origin(request: Request) -> str | None:
    origin = (request.headers.get("origin") or "").strip()
    if origin:
        return origin
    referer = (request.headers.get("referer") or "").strip()
    if referer:
        parsed = urlparse(referer)
        if parsed.scheme in {"http", "https"} and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}"
    return None


@router.get(
    "/google/status",
    response_model=GoogleConnectionStatusResponse,
    summary="Xem trạng thái kết nối Google Workspace cá nhân trong Tenant hiện tại",
)
async def get_google_status(
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> GoogleConnectionStatusResponse:
    return await GoogleOAuthService.get_status(db, context)


@router.post(
    "/google/oauth/start",
    response_model=GoogleOAuthStartResponse,
    summary="Khởi tạo luồng Google OAuth2 PKCE S256 (mọi nhân viên)",
)
async def start_google_oauth(
    raw_request: Request,
    payload: GoogleOAuthStartRequest = GoogleOAuthStartRequest(),
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> GoogleOAuthStartResponse:
    return await GoogleOAuthService.start_oauth(
        db,
        context,
        requested_redirect_uri=payload.redirect_uri,
        request_origin=_extract_request_origin(raw_request),
    )


@router.post(
    "/google/oauth/callback",
    response_model=GoogleConnectionStatusResponse,
    summary="Hoàn tất Google OAuth2 Callback (khớp EKP Bearer JWT + PKCE + Signed State)",
)
async def complete_google_oauth(
    payload: GoogleOAuthCallbackRequest,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> GoogleConnectionStatusResponse:
    return await GoogleOAuthService.complete_oauth(
        db,
        context,
        code=payload.code,
        state=payload.state,
    )


@router.delete(
    "/google/connection",
    response_model=GoogleDisconnectResponse,
    summary="Ngắt kết nối Google Workspace cá nhân và thu hồi token",
)
async def disconnect_google_account(
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> GoogleDisconnectResponse:
    disconnected, revoked = await GoogleOAuthService.disconnect(db, context)
    return GoogleDisconnectResponse(disconnected=disconnected, revoked_remote=revoked)


@router.get(
    "/google/tenant-config",
    response_model=TenantGoogleOAuthConfigResponse,
    summary="Lấy cấu hình & chính sách Google Workspace cấp Tenant (Admin)",
)
async def get_tenant_google_config(
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> TenantGoogleOAuthConfigResponse:
    _require_tenant_admin(context)
    row = await GoogleOAuthService.get_tenant_config(db, context.tenant_id)
    return GoogleOAuthService.to_tenant_config_response(context.tenant_id, row)


@router.put(
    "/google/tenant-config",
    response_model=TenantGoogleOAuthConfigResponse,
    summary="Cập nhật chính sách Google Workspace & OAuth Client riêng của Tenant (Admin)",
)
async def update_tenant_google_config(
    payload: TenantGoogleOAuthConfigUpdate,
    context: TenantContext = Depends(get_current_tenant_context),
    db: AsyncSession = Depends(get_db),
) -> TenantGoogleOAuthConfigResponse:
    _require_tenant_admin(context)
    return await GoogleOAuthService.upsert_tenant_config(db, context, payload)
