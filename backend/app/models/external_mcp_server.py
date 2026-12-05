"""
MÔ TẢ KIẾN TRÚC:
Model ExternalMCPServer lưu trữ các đường link MCP Server ngoài do người dùng / Tenant gắn vào
(ví dụ: GitHub MCP, Notion MCP, Jira MCP, hoặc Custom Enterprise MCP Server qua HTTP JSON-RPC 2.0).
Bảo mật:
- URL được kiểm tra chống SSRF (SEC-008) trước khi lưu và trước mọi lần gọi.
- Token xác thực (`bearer_token` nếu có) được mã hóa AES-256-GCM + PBKDF2-HMAC-SHA256, tuyệt đối
  không lưu plaintext trong DB và không lộ ra API response.
- Bật PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY` ở migration 0013).
"""

import uuid
from typing import Optional
from sqlalchemy import Boolean, ForeignKey, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDMixin


class ExternalMCPServer(Base, UUIDMixin, TimestampMixin):
    """Bảng lưu cấu hình đường link MCP Server ngoài gắn theo từng Tenant."""

    __tablename__ = "external_mcp_servers"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name", name="uq_tenant_ext_mcp_name"),
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    server_url: Mapped[str] = mapped_column(String(500), nullable=False)
    encrypted_auth_token: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    encryption_salt: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    auth_masked: Mapped[str] = mapped_column(String(40), default="none", nullable=False)
    uses_tenant_secret: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
