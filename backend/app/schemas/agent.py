"""
MÔ TẢ KIẾN TRÚC:
Schemas Pydantic v2 cho AI Agent Loop & Dynamic External MCP Server Links.
Mỗi vòng lặp Agent bắt buộc mang đủ 6 trường trạng thái:
`context`, `plan`, `task`, `pretask_result`, `tool_list`, `status`.
Hỗ trợ user gắn bất kỳ đường link MCP Server ngoài nào (trực tiếp hoặc lưu theo Tenant).
"""

from datetime import datetime
import uuid
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field


AgentStatusType = Literal[
    "planning",
    "tool_executing",
    "observing",
    "completed",
    "max_steps_reached",
    "blocked",
    "cancelled",
    "error",
]


class AdHocMCPServerLink(BaseModel):
    """Đường link MCP Server ngoài do người dùng gắn trực tiếp trong phiên hỏi đáp."""

    name: str = Field(..., min_length=1, max_length=80, pattern=r"^[a-zA-Z0-9._-]+$")
    url: str = Field(..., min_length=8, max_length=500)
    auth_token: Optional[str] = Field(default=None, max_length=500)


class ExternalMCPServerCreate(BaseModel):
    """Payload đăng ký lưu đường link MCP Server ngoài cho Tenant."""

    name: str = Field(..., min_length=1, max_length=80, pattern=r"^[a-zA-Z0-9._-]+$")
    server_url: str = Field(..., min_length=8, max_length=500)
    auth_token: Optional[str] = Field(default=None, max_length=500)
    tenant_secret: Optional[str] = Field(
        default=None,
        max_length=200,
        description="Nếu nhập, token MCP sẽ được mã hóa Zero-Knowledge bằng tenant_secret riêng.",
    )
    description: Optional[str] = Field(default=None, max_length=300)


class ExternalMCPServerResponse(BaseModel):
    """Thông tin link MCP Server ngoài đã lưu (ẩn hoàn toàn auth_token gốc)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    name: str
    server_url: str
    auth_masked: str
    uses_tenant_secret: bool
    description: Optional[str] = None
    is_active: bool
    created_at: datetime


class ExternalMCPProbeRequest(BaseModel):
    """Kiểm tra nhanh (initialize + tools/list) một link MCP Server do user dán vào."""

    server_url: str = Field(..., min_length=8, max_length=500)
    auth_token: Optional[str] = Field(default=None, max_length=500)


class ExternalMCPProbeResponse(BaseModel):
    """Kết quả handshake + danh sách tools khám phá được từ link MCP."""

    reachable: bool
    server_url: str
    protocol_version: Optional[str] = None
    tools_count: int = 0
    tools: List[Dict[str, Any]] = Field(default_factory=list)
    error: Optional[str] = None


class AgentToolCall(BaseModel):
    """Lời gọi một MCP Tool cụ thể do Agent quyết định trong một bước."""

    server: str = Field(..., min_length=1, max_length=80)
    name: str = Field(..., min_length=1, max_length=120)
    arguments: Dict[str, Any] = Field(default_factory=dict)


class AgentLoopState(BaseModel):
    """Trạng thái đầy đủ của Agent gửi đi ở mỗi vòng lặp (SR-018)."""

    step: int = Field(..., ge=1)
    context: Dict[str, Any] = Field(default_factory=dict)
    plan: List[str] = Field(default_factory=list)
    task: str = Field(..., min_length=1)
    pretask_result: Optional[str] = None
    tool_list: List[Dict[str, Any]] = Field(default_factory=list)
    status: AgentStatusType = "planning"
    tool_calls: List[AgentToolCall] = Field(default_factory=list)


class AgentQueryRequest(BaseModel):
    """Yêu cầu chạy AI Agent Loop đa nguồn qua các link MCP do user gắn."""

    query: str = Field(..., min_length=1, max_length=4000)
    mode: Literal["mock", "real", "hybrid"] = "hybrid"
    effort: Literal["fast", "high"] = Field(
        default="fast",
        description="'fast': chạy ít vòng lặp (<= 2 bước) & nén chặt token; 'high': suy luận nhiều vòng (<= 5 bước).",
    )
    max_steps: Optional[int] = Field(default=None, ge=1, le=5)
    # Gắn link MCP trực tiếp trong request (bất kỳ server nào: GitHub, Notion, Jira, Custom...)
    mcp_servers: List[AdHocMCPServerLink] = Field(default_factory=list)
    # Chọn từ danh sách link MCP Server đã lưu theo Tenant (UUID)
    mcp_server_ids: List[uuid.UUID] = Field(default_factory=list)
    # Tuỳ chọn giữ tương thích ngược & GitHub REST adapter nếu không chạy server GitHub MCP rời
    github_mcp_url: Optional[str] = Field(default=None, max_length=500)
    github_pat: Optional[str] = Field(default=None, max_length=500)
    github_repo: Optional[str] = Field(default=None, max_length=200)
    # Tuỳ chọn truy vấn Database MCP ngoài Zero-Knowledge
    db_connector_id: Optional[uuid.UUID] = None
    db_jwt: Optional[str] = None
    tenant_secret: Optional[str] = None
    write_approval_token: Optional[str] = Field(
        default=None,
        description="JWT dùng một lần do server ký xác nhận Human-in-the-Loop cho phép gọi 1 tool ghi cụ thể.",
    )
    google_workspace_mode: Literal["auto", "on", "off"] = Field(
        default="auto",
        description="'auto': tự nhận diện ý định Google; 'on': luôn nạp Google tools nếu đã OAuth; 'off': tắt Google.",
    )
    ephemeral_privacy: bool = Field(
        default=False,
        description="Bật để không lưu lượt hỏi-đáp này vào DB lịch sử chat.",
    )


class AgentWriteApprovalRequest(BaseModel):
    """Yêu cầu cấp token xác nhận Human-in-the-Loop cho một tool ghi cụ thể."""

    server: str = Field(..., min_length=1, max_length=80)
    tool_name: str = Field(..., min_length=1, max_length=120)
    arguments: Optional[Dict[str, Any]] = None
    expires_minutes: int = Field(default=5, ge=1, le=15)


class AgentWriteApprovalResponse(BaseModel):
    """Token xác nhận Human-in-the-Loop ngắn hạn dùng một lần."""

    approval_token: str
    server: str
    tool_name: str
    expires_minutes: int


class AgentQueryResponse(BaseModel):
    """Phản hồi chuẩn JSON sau khi AI Agent Loop kết thúc."""

    answer: str
    status: AgentStatusType
    steps_executed: int
    tokens_used: int
    trace: List[AgentLoopState] = Field(default_factory=list)
    pending_approval: Optional[Dict[str, Any]] = None
    used_google_mcp: bool = False
