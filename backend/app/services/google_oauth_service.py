"""
MÔ TẢ KIẾN TRÚC:
Quản lý toàn bộ luồng bảo mật OAuth2 cho Google Workspace theo từng (tenant_id, user_id):
- PKCE S256 + Signed State JWT ràng buộc chặt chẽ `tenant_id`, `user_id` và `jti` dùng một lần.
- Hỗ trợ Platform OAuth App mặc định (.env) lẫn Tenant Custom OAuth Client nội bộ (mã hóa AES-256-GCM).
- Privacy Shield:
  * Admin Tenant KHÔNG thể liệt kê, xem email hay giải mã token Google cá nhân của nhân viên.
  * Tùy chọn `allowed_domain` nếu doanh nghiệp muốn chặn gắn acc @gmail.com cá nhân.
  * Giải mã & làm mới access_token trong RAM theo coroutine; không giữ PostgreSQL connection khi gọi HTTP ngoài.
"""

import base64
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
import hashlib
import logging
import os
import secrets
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode, urlparse
import uuid

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from fastapi import HTTPException, status
import httpx
import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import rls
from app.core.config import settings
from app.core.context import TenantContext
from app.core.database import AsyncSessionLocal
from app.core.http_client import acquire_http_client
from app.models.google_integration import TenantGoogleOAuthConfig, UserGoogleConnection
from app.schemas.google_integration import (
    GoogleConnectionStatusResponse,
    GoogleOAuthStartResponse,
    TenantGoogleOAuthConfigResponse,
    TenantGoogleOAuthConfigUpdate,
)
from app.services.google_workspace_service import GoogleIntentRouter
from app.services.quota_service import mask_api_key
from app.services.telemetry_service import TelemetryService

logger = logging.getLogger(__name__)

GOOGLE_WORKSPACE_SCOPES: Tuple[str, ...] = (
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/drive.metadata.readonly",
    "https://www.googleapis.com/auth/documents",
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
)

_PENDING_OAUTH_CHALLENGES: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
_MAX_PENDING_CHALLENGES = 512


def _derive_aes_key(key_context: str, salt: bytes) -> bytes:
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=100_000,
    )
    return kdf.derive(key_context.encode("utf-8"))


def _encrypt_with_salt(plaintext: str, *, key_context: str, aad: str, salt: bytes) -> str:
    nonce = os.urandom(12)
    key = _derive_aes_key(key_context, salt)
    ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), aad.encode("utf-8"))
    return base64.urlsafe_b64encode(nonce + ct).decode("ascii")


def _decrypt_with_salt(ciphertext_b64: str, *, key_context: str, aad: str, salt_b64: str) -> str:
    salt = base64.urlsafe_b64decode(salt_b64.encode("ascii"))
    raw = base64.urlsafe_b64decode(ciphertext_b64.encode("ascii"))
    nonce, ct = raw[:12], raw[12:]
    key = _derive_aes_key(key_context, salt)
    plain = AESGCM(key).decrypt(nonce, ct, aad.encode("utf-8"))
    return plain.decode("utf-8")


def _user_token_key_context(tenant_id: uuid.UUID, user_id: uuid.UUID) -> str:
    return f"google-oauth-user:{tenant_id}:{user_id}:{settings.SECRET_KEY}"


def _tenant_client_key_context(tenant_id: uuid.UUID) -> str:
    return f"google-oauth-tenant:{tenant_id}:{settings.SECRET_KEY}"


def _purge_expired_challenges(now_ts: float) -> None:
    stale = [k for k, v in _PENDING_OAUTH_CHALLENGES.items() if float(v.get("expires_at", 0)) <= now_ts]
    for k in stale:
        _PENDING_OAUTH_CHALLENGES.pop(k, None)


class GoogleOAuthService:
    """Quản lý OAuth2 PKCE, mã hóa AES-256-GCM và làm mới token Google Workspace."""

    @staticmethod
    def is_platform_oauth_configured() -> bool:
        return bool(
            settings.GOOGLE_OAUTH_CLIENT_ID
            and settings.GOOGLE_OAUTH_CLIENT_ID.strip()
            and settings.GOOGLE_OAUTH_CLIENT_SECRET
            and settings.GOOGLE_OAUTH_CLIENT_SECRET.strip()
        )

    @classmethod
    def _resolve_redirect_uri(
        cls,
        requested_uri: Optional[str],
        request_origin: Optional[str] = None,
    ) -> str:
        whitelist = settings.google_oauth_redirect_whitelist
        candidate = (requested_uri or "").strip()
        if not candidate:
            if settings.GOOGLE_OAUTH_REDIRECT_URI and settings.GOOGLE_OAUTH_REDIRECT_URI.strip():
                candidate = settings.GOOGLE_OAUTH_REDIRECT_URI.strip()
            elif request_origin:
                candidate = f"{request_origin.rstrip('/')}/oauth/google/callback"
            elif whitelist:
                candidate = whitelist[0]

        parsed = urlparse(candidate)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.path != "/oauth/google/callback":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Redirect URI Google OAuth không hợp lệ (bắt buộc đúng đường dẫn /oauth/google/callback).",
            )
        if parsed.query or parsed.fragment:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Redirect URI OAuth không được chứa query hoặc fragment.",
            )

        is_prod = settings.ENVIRONMENT.lower() in {"production", "prod"}
        if is_prod and parsed.scheme != "https":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Production bắt buộc Redirect URI sử dụng HTTPS.",
            )

        normalized = f"{parsed.scheme}://{parsed.netloc}{parsed.path}"
        if whitelist and normalized not in whitelist:
            # Nếu cấu hình whitelist không khớp nhưng cùng origin hợp lệ trong non-prod localhost vẫn chặn URL lạ.
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Redirect URI không nằm trong danh sách được phép của hệ thống (Open Redirect Blocked).",
            )
        return normalized

    @classmethod
    async def get_tenant_config(
        cls,
        db: AsyncSession,
        tenant_id: uuid.UUID,
    ) -> Optional[TenantGoogleOAuthConfig]:
        return (
            await db.execute(
                select(TenantGoogleOAuthConfig).where(TenantGoogleOAuthConfig.tenant_id == tenant_id)
            )
        ).scalar_one_or_none()

    @classmethod
    def to_tenant_config_response(
        cls,
        tenant_id: uuid.UUID,
        row: Optional[TenantGoogleOAuthConfig],
    ) -> TenantGoogleOAuthConfigResponse:
        if row is None:
            return TenantGoogleOAuthConfigResponse(
                tenant_id=tenant_id,
                is_enabled=True,
                allow_write_tools=True,
                allowed_domain=None,
                has_custom_oauth_client=False,
                client_id=None,
                client_secret_masked=None,
                platform_oauth_configured=cls.is_platform_oauth_configured(),
                updated_at=None,
            )
        return TenantGoogleOAuthConfigResponse(
            tenant_id=tenant_id,
            is_enabled=bool(row.is_enabled),
            allow_write_tools=bool(row.allow_write_tools),
            allowed_domain=row.allowed_domain,
            has_custom_oauth_client=bool(row.client_id and row.encrypted_client_secret),
            client_id=row.client_id,
            client_secret_masked=row.client_secret_masked,
            platform_oauth_configured=cls.is_platform_oauth_configured(),
            updated_at=row.updated_at,
        )

    @classmethod
    async def upsert_tenant_config(
        cls,
        db: AsyncSession,
        context: TenantContext,
        data: TenantGoogleOAuthConfigUpdate,
    ) -> TenantGoogleOAuthConfigResponse:
        row = await cls.get_tenant_config(db, context.tenant_id)
        if row is None:
            row = TenantGoogleOAuthConfig(tenant_id=context.tenant_id)
            db.add(row)

        row.is_enabled = bool(data.is_enabled)
        row.allow_write_tools = bool(data.allow_write_tools)
        raw_domain = (data.allowed_domain or "").strip().lower().lstrip("@")
        row.allowed_domain = raw_domain or None
        row.updated_by = context.user_id

        if data.clear_custom_client:
            row.client_id = None
            row.encrypted_client_secret = None
            row.encryption_salt = None
            row.client_secret_masked = None
        else:
            if data.client_id is not None:
                row.client_id = data.client_id.strip() or None
            if data.client_secret is not None and data.client_secret.strip():
                secret_val = data.client_secret.strip()
                salt = os.urandom(16)
                row.encrypted_client_secret = _encrypt_with_salt(
                    secret_val,
                    key_context=_tenant_client_key_context(context.tenant_id),
                    aad=str(context.tenant_id),
                    salt=salt,
                )
                row.encryption_salt = base64.urlsafe_b64encode(salt).decode("ascii")
                row.client_secret_masked = mask_api_key(secret_val)

        if bool(row.client_id) ^ bool(row.encrypted_client_secret):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cần nhập đồng thời cả Client ID và Client Secret khi dùng OAuth App nội bộ riêng.",
            )

        await TelemetryService.record_event(
            db,
            event_type="google_tenant_config_updated",
            tenant_id=context.tenant_id,
            user_id=context.user_id,
            status_code=200,
            details={
                "is_enabled": row.is_enabled,
                "allow_write_tools": row.allow_write_tools,
                "has_domain_lock": bool(row.allowed_domain),
                "has_custom_oauth_client": bool(row.client_id),
            },
            persist=True,
        )
        await db.commit()
        await db.refresh(row)
        return cls.to_tenant_config_response(context.tenant_id, row)

    @classmethod
    async def _resolve_oauth_client(
        cls,
        db: AsyncSession,
        tenant_id: uuid.UUID,
    ) -> Tuple[str, str, str, Optional[TenantGoogleOAuthConfig]]:
        cfg = await cls.get_tenant_config(db, tenant_id)
        if cfg and not cfg.is_enabled:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Quản trị viên doanh nghiệp đã tắt tích hợp Google Workspace cho workspace này.",
            )

        if cfg and cfg.client_id and cfg.encrypted_client_secret and cfg.encryption_salt:
            try:
                client_secret = _decrypt_with_salt(
                    cfg.encrypted_client_secret,
                    key_context=_tenant_client_key_context(tenant_id),
                    aad=str(tenant_id),
                    salt_b64=cfg.encryption_salt,
                )
            except (InvalidTag, ValueError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Không thể giải mã cấu hình Google OAuth Client của doanh nghiệp.",
                ) from exc
            return "tenant", cfg.client_id, client_secret, cfg

        if cls.is_platform_oauth_configured():
            return (
                "platform",
                settings.GOOGLE_OAUTH_CLIENT_ID.strip(),  # type: ignore[union-attr]
                settings.GOOGLE_OAUTH_CLIENT_SECRET.strip(),  # type: ignore[union-attr]
                cfg,
            )

        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Hệ thống chưa cấu hình Google OAuth Client ID/Secret (.env hoặc cấu hình Tenant).",
        )

    @classmethod
    async def get_status(
        cls,
        db: AsyncSession,
        context: TenantContext,
    ) -> GoogleConnectionStatusResponse:
        cfg = await cls.get_tenant_config(db, context.tenant_id)
        conn = (
            await db.execute(
                select(UserGoogleConnection).where(
                    UserGoogleConnection.tenant_id == context.tenant_id,
                    UserGoogleConnection.user_id == context.user_id,
                    UserGoogleConnection.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()

        return GoogleConnectionStatusResponse(
            connected=conn is not None,
            google_email=conn.google_email if conn else None,
            google_name=conn.google_name if conn else None,
            granted_scopes=list(conn.granted_scopes or []) if conn else [],
            oauth_source=conn.oauth_app_source if conn else None,
            tenant_enabled=bool(cfg.is_enabled) if cfg is not None else True,
            tenant_allow_write=bool(cfg.allow_write_tools) if cfg is not None else True,
            allowed_domain=cfg.allowed_domain if cfg is not None else None,
            platform_oauth_configured=cls.is_platform_oauth_configured(),
            tenant_oauth_configured=bool(cfg and cfg.client_id and cfg.encrypted_client_secret),
            token_expires_at=conn.token_expires_at if conn else None,
            last_error=conn.last_error if conn else None,
        )

    @classmethod
    async def start_oauth(
        cls,
        db: AsyncSession,
        context: TenantContext,
        *,
        requested_redirect_uri: Optional[str] = None,
        request_origin: Optional[str] = None,
    ) -> GoogleOAuthStartResponse:
        oauth_source, client_id, _client_secret, cfg = await cls._resolve_oauth_client(db, context.tenant_id)
        redirect_uri = cls._resolve_redirect_uri(requested_redirect_uri, request_origin=request_origin)

        code_verifier = secrets.token_urlsafe(64)
        digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
        code_challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")

        now_utc = datetime.now(timezone.utc)
        ttl_sec = int(settings.GOOGLE_OAUTH_STATE_TTL_SECONDS)
        jti = str(uuid.uuid4())
        state_jwt = jwt.encode(
            {
                "token_type": "google_oauth_state",
                "jti": jti,
                "tenant_id": str(context.tenant_id),
                "user_id": str(context.user_id),
                "iat": now_utc,
                "exp": now_utc + timedelta(seconds=ttl_sec),
            },
            settings.SECRET_KEY,
            algorithm=settings.ALGORITHM,
        )

        now_mono = time.monotonic()
        _purge_expired_challenges(now_mono)
        _PENDING_OAUTH_CHALLENGES[jti] = {
            "code_verifier": code_verifier,
            "tenant_id": str(context.tenant_id),
            "user_id": str(context.user_id),
            "redirect_uri": redirect_uri,
            "oauth_source": oauth_source,
            "client_id": client_id,
            "expires_at": now_mono + ttl_sec,
        }
        while len(_PENDING_OAUTH_CHALLENGES) > _MAX_PENDING_CHALLENGES:
            _PENDING_OAUTH_CHALLENGES.popitem(last=False)

        auth_params: Dict[str, str] = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": " ".join(GOOGLE_WORKSPACE_SCOPES),
            "access_type": "offline",
            "include_granted_scopes": "true",
            "prompt": "consent select_account",
            "state": state_jwt,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        if cfg and cfg.allowed_domain:
            auth_params["hd"] = cfg.allowed_domain

        authorize_url = f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(auth_params)}"
        return GoogleOAuthStartResponse(
            authorize_url=authorize_url,
            state=state_jwt,
            expires_in_seconds=ttl_sec,
            oauth_source=oauth_source,
        )

    @classmethod
    async def complete_oauth(
        cls,
        db: AsyncSession,
        context: TenantContext,
        *,
        code: str,
        state: str,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> GoogleConnectionStatusResponse:
        try:
            payload = jwt.decode(state, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tham số OAuth state không hợp lệ hoặc đã hết hạn.",
            ) from exc

        if payload.get("token_type") != "google_oauth_state" or not payload.get("jti"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Loại OAuth state không hợp lệ.",
            )

        if (
            payload.get("tenant_id") != str(context.tenant_id)
            or payload.get("user_id") != str(context.user_id)
        ):
            logger.warning(
                "GOOGLE_OAUTH_SESSION_MISMATCH expected_tenant=%s state_tenant=%s",
                context.tenant_id,
                payload.get("tenant_id"),
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="OAuth state không thuộc phiên người dùng hoặc doanh nghiệp hiện tại (CSRF Blocked).",
            )

        jti = str(payload["jti"])
        challenge = _PENDING_OAUTH_CHALLENGES.pop(jti, None)
        if not challenge or float(challenge.get("expires_at", 0)) <= time.monotonic():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Phiên xác thực Google OAuth đã hết hạn hoặc đã được sử dụng.",
            )
        if challenge["tenant_id"] != str(context.tenant_id) or challenge["user_id"] != str(context.user_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Phiên OAuth PKCE không khớp với tài khoản hiện tại.",
            )

        oauth_source, client_id, client_secret, cfg = await cls._resolve_oauth_client(db, context.tenant_id)
        if client_id != challenge["client_id"]:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cấu hình Google OAuth của Tenant đã thay đổi trong lúc xác thực; vui lòng thử lại.",
            )

        async with acquire_http_client(transport=transport) as client:
            token_resp = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "code": code.strip(),
                    "code_verifier": challenge["code_verifier"],
                    "grant_type": "authorization_code",
                    "redirect_uri": challenge["redirect_uri"],
                },
                timeout=15.0,
                follow_redirects=False,
            )
            if token_resp.status_code != 200:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Không thể đổi Google Authorization Code lấy access token.",
                )
            token_data = token_resp.json()
            access_token = str(token_data.get("access_token") or "").strip()
            if not access_token:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Google OAuth không trả về access_token hợp lệ.",
                )

            userinfo_resp = await client.get(
                "https://openidconnect.googleapis.com/v1/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
                timeout=12.0,
                follow_redirects=False,
            )
            if userinfo_resp.status_code != 200:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Không thể xác minh thông tin tài khoản Google từ OpenID UserInfo.",
                )
            userinfo = userinfo_resp.json()

        if userinfo.get("email_verified") is False:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tài khoản Google chưa xác minh email (email_verified=false).",
            )

        google_sub = str(userinfo.get("sub") or "").strip()
        google_email = str(userinfo.get("email") or "").strip().lower()
        google_name = str(userinfo.get("name") or "").strip() or None
        if not google_sub or not google_email or "@" not in google_email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Google không cung cấp danh tính email hợp lệ.",
            )

        if cfg and cfg.allowed_domain:
            required_domain = cfg.allowed_domain.strip().lower()
            email_domain = google_email.rsplit("@", 1)[-1]
            hosted_domain = str(userinfo.get("hd") or "").strip().lower()
            if email_domain != required_domain and hosted_domain != required_domain:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Doanh nghiệp chỉ cho phép kết nối email Google Workspace thuộc domain @{required_domain}.",
                )

        existing = (
            await db.execute(
                select(UserGoogleConnection).where(
                    UserGoogleConnection.tenant_id == context.tenant_id,
                    UserGoogleConnection.user_id == context.user_id,
                )
            )
        ).scalar_one_or_none()

        refresh_token = str(token_data.get("refresh_token") or "").strip()
        if not refresh_token and existing is not None:
            try:
                refresh_token = _decrypt_with_salt(
                    existing.encrypted_refresh_token,
                    key_context=_user_token_key_context(context.tenant_id, context.user_id),
                    aad=f"{context.tenant_id}:{context.user_id}",
                    salt_b64=existing.encryption_salt,
                )
            except (InvalidTag, ValueError):
                refresh_token = ""

        if not refresh_token:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Google không cấp refresh_token; vui lòng chọn cấp quyền lại (prompt=consent).",
            )

        salt = os.urandom(16)
        salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
        key_ctx = _user_token_key_context(context.tenant_id, context.user_id)
        aad = f"{context.tenant_id}:{context.user_id}"

        enc_access = _encrypt_with_salt(access_token, key_context=key_ctx, aad=aad, salt=salt)
        enc_refresh = _encrypt_with_salt(refresh_token, key_context=key_ctx, aad=aad, salt=salt)
        expires_in = max(60, int(token_data.get("expires_in") or 3600))
        expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)
        raw_scope = str(token_data.get("scope") or " ".join(GOOGLE_WORKSPACE_SCOPES))
        scopes_list = [s for s in raw_scope.split() if s]

        if existing is None:
            conn = UserGoogleConnection(
                tenant_id=context.tenant_id,
                user_id=context.user_id,
                google_sub=google_sub,
                google_email=google_email,
                google_name=google_name,
                granted_scopes=scopes_list,
                encrypted_access_token=enc_access,
                encrypted_refresh_token=enc_refresh,
                encryption_salt=salt_b64,
                token_expires_at=expires_at,
                last_refreshed_at=datetime.now(timezone.utc),
                oauth_app_source=oauth_source,
                last_error=None,
                is_active=True,
            )
            db.add(conn)
        else:
            existing.google_sub = google_sub
            existing.google_email = google_email
            existing.google_name = google_name
            existing.granted_scopes = scopes_list
            existing.encrypted_access_token = enc_access
            existing.encrypted_refresh_token = enc_refresh
            existing.encryption_salt = salt_b64
            existing.token_expires_at = expires_at
            existing.last_refreshed_at = datetime.now(timezone.utc)
            existing.oauth_app_source = oauth_source
            existing.last_error = None
            existing.is_active = True

        # Zero-PII Telemetry: không bao giờ lưu google_email hay thông tin cá nhân vào telemetry_logs.
        await TelemetryService.record_event(
            db,
            event_type="google_oauth_connected",
            tenant_id=context.tenant_id,
            user_id=context.user_id,
            status_code=200,
            details={"oauth_source": oauth_source, "scopes_count": len(scopes_list)},
            persist=True,
        )
        await db.commit()
        return await cls.get_status(db, context)

    @classmethod
    async def disconnect(
        cls,
        db: AsyncSession,
        context: TenantContext,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> Tuple[bool, bool]:
        conn = (
            await db.execute(
                select(UserGoogleConnection).where(
                    UserGoogleConnection.tenant_id == context.tenant_id,
                    UserGoogleConnection.user_id == context.user_id,
                )
            )
        ).scalar_one_or_none()
        if conn is None:
            return False, False

        token_to_revoke = ""
        key_ctx = _user_token_key_context(context.tenant_id, context.user_id)
        aad = f"{context.tenant_id}:{context.user_id}"
        try:
            token_to_revoke = _decrypt_with_salt(
                conn.encrypted_refresh_token,
                key_context=key_ctx,
                aad=aad,
                salt_b64=conn.encryption_salt,
            )
        except (InvalidTag, ValueError):
            if conn.encrypted_access_token:
                try:
                    token_to_revoke = _decrypt_with_salt(
                        conn.encrypted_access_token,
                        key_context=key_ctx,
                        aad=aad,
                        salt_b64=conn.encryption_salt,
                    )
                except (InvalidTag, ValueError):
                    token_to_revoke = ""

        revoked_remote = False
        if token_to_revoke:
            try:
                async with acquire_http_client(transport=transport) as client:
                    rev_resp = await client.post(
                        "https://oauth2.googleapis.com/revoke",
                        params={"token": token_to_revoke},
                        timeout=8.0,
                        follow_redirects=False,
                    )
                    revoked_remote = rev_resp.status_code == 200
            except httpx.HTTPError as exc:
                logger.warning("Không thể gọi revoke tới Google (vẫn xóa bản ghi nội bộ): %s", type(exc).__name__)

        await db.delete(conn)
        await TelemetryService.record_event(
            db,
            event_type="google_oauth_disconnected",
            tenant_id=context.tenant_id,
            user_id=context.user_id,
            status_code=200,
            details={"revoked_remote": revoked_remote},
            persist=True,
        )
        await db.commit()
        return True, revoked_remote

    @classmethod
    async def _persist_refreshed_tokens(
        cls,
        db: AsyncSession,
        context: TenantContext,
        *,
        access_token: str,
        refresh_token: str,
        expires_at: datetime,
    ) -> None:
        salt = os.urandom(16)
        salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
        key_ctx = _user_token_key_context(context.tenant_id, context.user_id)
        aad = f"{context.tenant_id}:{context.user_id}"
        enc_access = _encrypt_with_salt(access_token, key_context=key_ctx, aad=aad, salt=salt)
        enc_refresh = _encrypt_with_salt(refresh_token, key_context=key_ctx, aad=aad, salt=salt)

        is_postgres = db.bind is not None and db.bind.dialect.name == "postgresql"
        if is_postgres:
            tenant_tok = rls.current_tenant_id.set(str(context.tenant_id))
            user_tok = rls.current_user_id.set(str(context.user_id))
            bypass_tok = rls.rls_bypass.set(False)
            try:
                async with AsyncSessionLocal() as write_db:
                    row = (
                        await write_db.execute(
                            select(UserGoogleConnection).where(
                                UserGoogleConnection.tenant_id == context.tenant_id,
                                UserGoogleConnection.user_id == context.user_id,
                            )
                        )
                    ).scalar_one_or_none()
                    if row is not None:
                        row.encrypted_access_token = enc_access
                        row.encrypted_refresh_token = enc_refresh
                        row.encryption_salt = salt_b64
                        row.token_expires_at = expires_at
                        row.last_refreshed_at = datetime.now(timezone.utc)
                        row.last_error = None
                        await write_db.commit()
            finally:
                rls.rls_bypass.reset(bypass_tok)
                rls.current_user_id.reset(user_tok)
                rls.current_tenant_id.reset(tenant_tok)
            return

        row = (
            await db.execute(
                select(UserGoogleConnection).where(
                    UserGoogleConnection.tenant_id == context.tenant_id,
                    UserGoogleConnection.user_id == context.user_id,
                )
            )
        ).scalar_one_or_none()
        if row is not None:
            row.encrypted_access_token = enc_access
            row.encrypted_refresh_token = enc_refresh
            row.encryption_salt = salt_b64
            row.token_expires_at = expires_at
            row.last_refreshed_at = datetime.now(timezone.utc)
            row.last_error = None
            await db.commit()

    @classmethod
    async def should_route_to_google_agent(
        cls,
        db: AsyncSession,
        context: TenantContext,
        *,
        query: str,
        google_workspace_mode: str = "auto",
    ) -> bool:
        """Quyết định có chuyển câu hỏi sang AgentOrchestrator để dùng Google Workspace tools hay không."""
        if google_workspace_mode == "off":
            return False
        cfg = await cls.get_tenant_config(db, context.tenant_id)
        if cfg is not None and not cfg.is_enabled:
            return False

        conn_id = (
            await db.execute(
                select(UserGoogleConnection.id).where(
                    UserGoogleConnection.tenant_id == context.tenant_id,
                    UserGoogleConnection.user_id == context.user_id,
                    UserGoogleConnection.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if conn_id is None:
            return False

        if google_workspace_mode == "on":
            return True
        return bool(GoogleIntentRouter.detect_categories(query))

    @classmethod
    async def can_user_self_approve_google_write(
        cls,
        db: AsyncSession,
        context: TenantContext,
    ) -> Tuple[bool, str]:
        """Kiểm tra chính sách Tenant & trạng thái kết nối trước khi cho phép nhân viên duyệt tool ghi Google."""
        cfg = await cls.get_tenant_config(db, context.tenant_id)
        if cfg is not None:
            if not cfg.is_enabled:
                return False, "Quản trị viên doanh nghiệp đã tắt tích hợp Google Workspace."
            if not cfg.allow_write_tools:
                return False, "Doanh nghiệp đang bật chế độ chỉ đọc (Read-Only) cho Google Workspace."

        conn_id = (
            await db.execute(
                select(UserGoogleConnection.id).where(
                    UserGoogleConnection.tenant_id == context.tenant_id,
                    UserGoogleConnection.user_id == context.user_id,
                    UserGoogleConnection.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if conn_id is None:
            return False, "Bạn chưa kết nối tài khoản Google Workspace cá nhân trong doanh nghiệp này."
        return True, ""

    @classmethod
    async def prepare_agent_runtime(
        cls,
        db: AsyncSession,
        context: TenantContext,
        *,
        query: str,
        google_workspace_mode: str = "auto",
        require_active: bool = False,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Giải mã access_token (và tự refresh nếu sắp hết hạn) vào RAM cục bộ cho coroutine hiện tại.
        Chỉ kích hoạt Google tools khi bật hoặc IntentRouter khớp từ khóa (mode='auto').
        """
        if google_workspace_mode == "off" and not require_active:
            return None

        cfg = await cls.get_tenant_config(db, context.tenant_id)
        if cfg is not None and not cfg.is_enabled:
            return None

        conn = (
            await db.execute(
                select(UserGoogleConnection).where(
                    UserGoogleConnection.tenant_id == context.tenant_id,
                    UserGoogleConnection.user_id == context.user_id,
                    UserGoogleConnection.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if conn is None:
            return None

        categories: Optional[Set[str]] = None
        if not require_active and google_workspace_mode == "auto":
            categories = GoogleIntentRouter.detect_categories(query)
            if not categories:
                return None

        key_ctx = _user_token_key_context(context.tenant_id, context.user_id)
        aad = f"{context.tenant_id}:{context.user_id}"
        try:
            refresh_token = _decrypt_with_salt(
                conn.encrypted_refresh_token,
                key_context=key_ctx,
                aad=aad,
                salt_b64=conn.encryption_salt,
            )
            access_token = (
                _decrypt_with_salt(
                    conn.encrypted_access_token,
                    key_context=key_ctx,
                    aad=aad,
                    salt_b64=conn.encryption_salt,
                )
                if conn.encrypted_access_token
                else ""
            )
        except (InvalidTag, ValueError):
            logger.warning("Không giải mã được Google OAuth token cho user=%s", context.user_id)
            return None

        now_utc = datetime.now(timezone.utc)
        expires_at = conn.token_expires_at
        if expires_at is not None and expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)

        needs_refresh = (not access_token) or (expires_at is None) or (expires_at <= now_utc + timedelta(seconds=60))
        if needs_refresh:
            _, client_id, client_secret, _ = await cls._resolve_oauth_client(db, context.tenant_id)
            if db.bind is not None and db.bind.dialect.name == "postgresql":
                await db.close()
            try:
                async with acquire_http_client(transport=transport) as client:
                    ref_resp = await client.post(
                        "https://oauth2.googleapis.com/token",
                        data={
                            "client_id": client_id,
                            "client_secret": client_secret,
                            "refresh_token": refresh_token,
                            "grant_type": "refresh_token",
                        },
                        timeout=12.0,
                        follow_redirects=False,
                    )
                if ref_resp.status_code != 200:
                    return None
                ref_data = ref_resp.json()
                access_token = str(ref_data.get("access_token") or "").strip()
                if not access_token:
                    return None
                new_refresh = str(ref_data.get("refresh_token") or "").strip() or refresh_token
                new_exp = now_utc + timedelta(seconds=max(60, int(ref_data.get("expires_in") or 3600)))
                await cls._persist_refreshed_tokens(
                    db,
                    context,
                    access_token=access_token,
                    refresh_token=new_refresh,
                    expires_at=new_exp,
                )
            except httpx.HTTPError as exc:
                logger.warning("Làm mới Google access token thất bại: %s", type(exc).__name__)
                return None

        return {
            "access_token": access_token,
            "allow_write_tools": bool(cfg.allow_write_tools) if cfg is not None else True,
            "categories": categories,
            "account_hint": conn.google_email,
        }
