"""
MÔ TẢ KIẾN TRÚC:
Pydantic v2 Schemas cho tích hợp Google Workspace OAuth2, Chính sách Tenant,
Kết nối cá nhân của nhân viên và Human-in-the-Loop Execute Approved Tool.
Tuyệt đối không trả token OAuth hay client_secret dạng plaintext trong bất kỳ Response DTO nào.
"""

from datetime import datetime
import uuid
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.agent import AdHocMCPServerLink


class GoogleOAuthStartRequest(BaseModel):
    """Yêu cầu khởi tạo luồng OAuth2 PKCE S256 từ frontend SPA."""

    redirect_uri: Optional[str] = Field(
        default=None,
        max_length=500,
        description="Redirect URI đích (/oauth/google/callback); phải nằm trong whitelist của hệ thống.",
    )


class GoogleOAuthStartResponse(BaseModel):
    """URL consent kèm signed state JWT & thông tin nguồn OAuth App."""

    authorize_url: str
    state: str
    expires_in_seconds: int
    oauth_source: str


class GoogleOAuthCallbackRequest(BaseModel):
    """Payload SPA callback gửi lên backend kèm Bearer JWT để xác nhận đồng thời hai phiên."""

    code: str = Field(..., min_length=4, max_length=2048)
    state: str = Field(..., min_length=16, max_length=4096)


class GoogleConnectionStatusResponse(BaseModel):
    """Trạng thái kết nối Google Workspace của chính người dùng hiện tại trong Tenant."""

    connected: bool
    google_email: Optional[str] = None
    google_name: Optional[str] = None
    granted_scopes: List[str] = Field(default_factory=list)
    oauth_source: Optional[str] = None
    tenant_enabled: bool = True
    tenant_allow_write: bool = True
    allowed_domain: Optional[str] = None
    platform_oauth_configured: bool = False
    tenant_oauth_configured: bool = False
    token_expires_at: Optional[datetime] = None
    last_error: Optional[str] = None


class GoogleDisconnectResponse(BaseModel):
    """Kết quả thu hồi và xóa kết nối Google cá nhân."""

    disconnected: bool
    revoked_remote: bool


class TenantGoogleOAuthConfigUpdate(BaseModel):
    """Payload cấu hình chính sách Google Workspace & OAuth Client nội bộ cho Tenant Admin."""

    is_enabled: bool = True
    allow_write_tools: bool = True
    allowed_domain: Optional[str] = Field(
        default=None,
        max_length=120,
        description="Nếu nhập (vd 'congty.com'), từ chối kết nối @gmail.com cá nhân ngoài domain công ty.",
    )
    client_id: Optional[str] = Field(default=None, max_length=255)
    client_secret: Optional[str] = Field(default=None, max_length=500)
    clear_custom_client: bool = False


class TenantGoogleOAuthConfigResponse(BaseModel):
    """Cấu hình Google Workspace của Tenant (ẩn client_secret gốc, chỉ trả bản che)."""

    model_config = ConfigDict(from_attributes=True)

    tenant_id: uuid.UUID
    is_enabled: bool
    allow_write_tools: bool
    allowed_domain: Optional[str] = None
    has_custom_oauth_client: bool
    client_id: Optional[str] = None
    client_secret_masked: Optional[str] = None
    platform_oauth_configured: bool
    updated_at: Optional[datetime] = None


class AgentPendingWriteApproval(BaseModel):
    """Payload tạm dừng Human-in-the-Loop gửi về Chat UI chờ nhân viên bấm xác nhận."""

    server: str
    tool_name: str
    arguments: Dict[str, Any] = Field(default_factory=dict)
    args_sha256: str
    summary: str
    account_hint: Optional[str] = None


class AgentExecuteApprovedToolRequest(BaseModel):
    """Thực thi tất định đúng 1 tool ghi đã được người dùng cấp write_approval_token."""

    server: str = Field(..., min_length=1, max_length=80)
    tool_name: str = Field(..., min_length=1, max_length=120)
    arguments: Dict[str, Any] = Field(default_factory=dict)
    write_approval_token: str = Field(..., min_length=16, max_length=4096)
    session_id: Optional[uuid.UUID] = None
    ephemeral_privacy: bool = False
    mcp_servers: List[AdHocMCPServerLink] = Field(default_factory=list)
    mcp_server_ids: List[uuid.UUID] = Field(default_factory=list)
    github_pat: Optional[str] = Field(default=None, max_length=500)
    github_repo: Optional[str] = Field(default=None, max_length=200)
    db_connector_id: Optional[uuid.UUID] = None
    db_jwt: Optional[str] = None
    tenant_secret: Optional[str] = None


class AgentExecuteApprovedToolResponse(BaseModel):
    """Kết quả thực thi tất định một tool ghi sau khi người dùng xác nhận HITL."""

    ok: bool
    server: str
    tool_name: str
    raw_text: str
    observation: str
    result_data: Dict[str, Any] = Field(default_factory=dict)
