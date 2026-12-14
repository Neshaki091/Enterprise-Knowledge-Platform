"""
MÔ TẢ KIẾN TRÚC:
Models SQLAlchemy 2.0 cho tích hợp Google Workspace OAuth2 theo từng (tenant_id, user_id):
1. `TenantGoogleOAuthConfig`: Chính sách của Doanh nghiệp (bật/tắt Google Workspace trong chat,
   khóa Read-Only toàn Tenant, giới hạn domain Google Workspace `allowed_domain`, và tùy chọn
   cấu hình OAuth Client nội bộ riêng mã hóa AES-256-GCM + PBKDF2).
2. `UserGoogleConnection`: Token OAuth2 cá nhân của từng nhân viên, cô lập nghiêm ngặt theo
   `(tenant_id, user_id)` với PostgreSQL `FORCE ROW LEVEL SECURITY` hai khóa (`tenant_id` & `user_id`)
   và mã hóa AES-256-GCM + PBKDF2-HMAC-SHA256 riêng cho từng bản ghi.
"""

from datetime import datetime
import uuid
from typing import List, Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, JSON, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDMixin


class TenantGoogleOAuthConfig(Base, UUIDMixin, TimestampMixin):
    """Cấu hình & chính sách Google Workspace OAuth2 ở cấp Tenant."""

    __tablename__ = "tenant_google_oauth_configs"
    __table_args__ = (
        UniqueConstraint("tenant_id", name="uq_tenant_google_oauth_tenant"),
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allow_write_tools: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    client_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    encrypted_client_secret: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    encryption_salt: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    client_secret_masked: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    allowed_domain: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    updated_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )


class UserGoogleConnection(Base, UUIDMixin, TimestampMixin):
    """Kết nối Google Workspace OAuth2 riêng tư của từng nhân viên trong một Tenant."""

    __tablename__ = "user_google_connections"
    __table_args__ = (
        UniqueConstraint("tenant_id", "user_id", name="uq_user_google_tenant_user"),
        Index("ix_user_google_tenant_user_active", "tenant_id", "user_id", "is_active"),
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    google_sub: Mapped[str] = mapped_column(String(128), nullable=False)
    google_email: Mapped[str] = mapped_column(String(255), nullable=False)
    google_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    granted_scopes: Mapped[List[str]] = mapped_column(JSON, default=list, nullable=False)

    encrypted_access_token: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    encrypted_refresh_token: Mapped[str] = mapped_column(Text, nullable=False)
    encryption_salt: Mapped[str] = mapped_column(String(64), nullable=False)

    token_expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_refreshed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    oauth_app_source: Mapped[str] = mapped_column(String(20), default="platform", nullable=False)
    last_error: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
