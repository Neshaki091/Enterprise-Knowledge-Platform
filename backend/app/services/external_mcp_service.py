"""
MÔ TẢ KIẾN TRÚC:
Quản lý các đường link MCP Server ngoài mà người dùng / doanh nghiệp gắn vào hệ thống.
- Kiểm tra SSRF async trước khi lưu URL.
- Mã hóa `auth_token` bằng AES-256-GCM + PBKDF2 (100k vòng), hỗ trợ Zero-Knowledge với
  `tenant_secret` riêng hoặc khóa dẫn xuất theo tenant từ `settings.SECRET_KEY`.
- Không bao giờ trả plaintext `auth_token` ra API response hoặc log.
"""

import base64
import os
import uuid
from typing import List, Optional, Tuple

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.mcp_client import parse_github_repo_url, validate_external_mcp_url
from app.core.config import settings
from app.models.external_mcp_server import ExternalMCPServer
from app.schemas.agent import ExternalMCPServerCreate
from app.services.quota_service import mask_api_key


def _derive_mcp_key(tenant_id: uuid.UUID, secret_material: str, salt: bytes) -> bytes:
    """Dẫn xuất khóa AES-256 từ secret theo tenant + salt."""
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=100_000,
    )
    return kdf.derive(f"ext-mcp:{tenant_id}:{secret_material}".encode("utf-8"))


class ExternalMCPService:
    """CRUD & giải mã an toàn trong RAM cho các link MCP Server ngoài."""

    @classmethod
    def encrypt_token(
        cls,
        token: str,
        tenant_id: uuid.UUID,
        tenant_secret: Optional[str] = None,
    ) -> Tuple[str, str, bool]:
        """Mã hóa `auth_token` bằng AES-256-GCM; trả về (cipher_b64, salt_b64, uses_tenant_secret)."""
        salt = os.urandom(16)
        nonce = os.urandom(12)
        uses_zk = bool(tenant_secret and tenant_secret.strip())
        secret_material = tenant_secret.strip() if uses_zk else settings.SECRET_KEY
        key = _derive_mcp_key(tenant_id, secret_material, salt)
        ct = AESGCM(key).encrypt(nonce, token.encode("utf-8"), str(tenant_id).encode("utf-8"))
        return (
            base64.urlsafe_b64encode(nonce + ct).decode("ascii"),
            base64.urlsafe_b64encode(salt).decode("ascii"),
            uses_zk,
        )

    @classmethod
    def decrypt_token(
        cls,
        server: ExternalMCPServer,
        tenant_secret: Optional[str] = None,
    ) -> Optional[str]:
        """Giải mã `auth_token` tạm thời trong RAM để gọi MCP Server ngoài."""
        if not server.encrypted_auth_token or not server.encryption_salt:
            return None
        if server.uses_tenant_secret and not (tenant_secret and tenant_secret.strip()):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"MCP Server '{server.name}' yêu cầu nhập tenant_secret để giải mã token.",
            )
        try:
            salt = base64.urlsafe_b64decode(server.encryption_salt.encode("ascii"))
            raw = base64.urlsafe_b64decode(server.encrypted_auth_token.encode("ascii"))
            nonce, ct = raw[:12], raw[12:]
            secret_material = tenant_secret.strip() if server.uses_tenant_secret else settings.SECRET_KEY
            key = _derive_mcp_key(server.tenant_id, secret_material, salt)
            plaintext = AESGCM(key).decrypt(nonce, ct, str(server.tenant_id).encode("utf-8"))
            return plaintext.decode("utf-8")
        except (InvalidTag, ValueError, Exception):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Không thể giải mã token cho MCP Server '{server.name}': sai tenant_secret.",
            )

    @classmethod
    async def create_server(
        cls,
        db: AsyncSession,
        tenant_id: uuid.UUID,
        user_id: uuid.UUID,
        data: ExternalMCPServerCreate,
        allow_mock_url: bool = False,
    ) -> ExternalMCPServer:
        """Validate URL chống SSRF rồi lưu đường link MCP Server ngoài cho Tenant."""
        clean_url = await validate_external_mcp_url(data.server_url, allow_mock_bypass=allow_mock_url)
        parse_github_repo_url(clean_url)

        dup = (
            await db.execute(
                select(ExternalMCPServer).where(
                    ExternalMCPServer.tenant_id == tenant_id,
                    ExternalMCPServer.name == data.name.strip(),
                )
            )
        ).scalar_one_or_none()
        if dup:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"MCP Server '{data.name}' đã tồn tại trong doanh nghiệp này.",
            )

        encrypted_token: Optional[str] = None
        salt_b64: Optional[str] = None
        uses_zk = False
        masked = "none"
        raw_token = (data.auth_token or "").strip()
        if raw_token:
            encrypted_token, salt_b64, uses_zk = cls.encrypt_token(
                raw_token,
                tenant_id=tenant_id,
                tenant_secret=data.tenant_secret,
            )
            masked = mask_api_key(raw_token)

        record = ExternalMCPServer(
            tenant_id=tenant_id,
            created_by=user_id,
            name=data.name.strip(),
            server_url=clean_url,
            encrypted_auth_token=encrypted_token,
            encryption_salt=salt_b64,
            auth_masked=masked,
            uses_tenant_secret=uses_zk,
            description=data.description.strip() if data.description else None,
            is_active=True,
        )
        db.add(record)
        await db.commit()
        await db.refresh(record)
        return record

    @classmethod
    async def list_servers(
        cls,
        db: AsyncSession,
        tenant_id: uuid.UUID,
    ) -> List[ExternalMCPServer]:
        """Liệt kê tất cả MCP Server links đang hoạt động của Tenant."""
        rows = (
            await db.execute(
                select(ExternalMCPServer)
                .where(
                    ExternalMCPServer.tenant_id == tenant_id,
                    ExternalMCPServer.is_active.is_(True),
                )
                .order_by(ExternalMCPServer.created_at.desc())
            )
        ).scalars().all()
        return list(rows)

    @classmethod
    async def get_server(
        cls,
        db: AsyncSession,
        tenant_id: uuid.UUID,
        server_id: uuid.UUID,
    ) -> ExternalMCPServer:
        """Lấy 1 MCP Server theo ID thuộc đúng Tenant (Fail-Closed 404)."""
        row = (
            await db.execute(
                select(ExternalMCPServer).where(
                    ExternalMCPServer.id == server_id,
                    ExternalMCPServer.tenant_id == tenant_id,
                    ExternalMCPServer.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy kết nối MCP Server ngoài.",
            )
        return row

    @classmethod
    async def delete_server(
        cls,
        db: AsyncSession,
        tenant_id: uuid.UUID,
        server_id: uuid.UUID,
    ) -> None:
        """Xóa link MCP Server ngoài khỏi Tenant."""
        row = await cls.get_server(db, tenant_id, server_id)
        await db.delete(row)
        await db.commit()
