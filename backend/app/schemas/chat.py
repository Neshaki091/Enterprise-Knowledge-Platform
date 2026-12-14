"""
MÔ TẢ KIẾN TRÚC:
Pydantic Schemas phục vụ yêu cầu hỏi đáp RAG (Chat Query) và trích dẫn nguồn (Citations).
"""

import uuid
from typing import Optional, List, Dict, Any, Literal
from pydantic import BaseModel, Field, ConfigDict, field_validator
from app.schemas.agent import AdHocMCPServerLink
from app.schemas.search import SearchResultItem


class ChatCitation(BaseModel):
    """Schema thông tin một nguồn trích dẫn chứng cứ."""
    model_config = ConfigDict(from_attributes=True)

    document_id: uuid.UUID
    document_title: str
    heading: Optional[str] = None
    child_chunk_id: uuid.UUID
    score: float


class ChatQueryRequest(BaseModel):
    """Schema yêu cầu hỏi đáp tri thức qua RAG."""
    query: str = Field(..., min_length=2, max_length=2000, description="Câu hỏi của người dùng")
    top_k: int = Field(3, ge=1, le=10, description="Số lượng phân đoạn cần tra cứu (mặc định 3 để tối ưu 16K TPM)")
    max_context_tokens: int = Field(550, ge=100, le=1500, description="Trần token tối đa cho phần ngữ cảnh đã nén gửi tới LLM")
    department_id: Optional[uuid.UUID] = Field(None, description="Lọc theo phòng ban")
    session_id: Optional[uuid.UUID] = Field(
        None,
        description="ID phiên hội thoại do client giữ; bỏ trống thì server tạo mới mỗi lượt",
    )
    mode: str = Field(
        "hybrid",
        description="Chế độ suy luận: 'hybrid' (mặc định: gọi Cloud LLM thật kèm fallback an toàn), 'real', 'mock', 'retrieval_only'"
    )
    effort: Literal["fast", "high"] = Field(
        "fast",
        description="'fast': hỏi đáp RAG 1 bước (1 RPM) hoặc Agent <= 2 vòng nếu có MCP link; 'high': Agent Loop nhiều vòng (<= 5 bước)."
    )
    max_steps: Optional[int] = Field(None, ge=1, le=5, description="Giới hạn số vòng lặp Agent nếu chạy chế độ nhiều vòng")
    mcp_servers: List[AdHocMCPServerLink] = Field(default_factory=list, description="Link MCP Server ngoài gắn trực tiếp")
    mcp_server_ids: List[uuid.UUID] = Field(default_factory=list, description="ID link MCP Server ngoài đã lưu")
    google_workspace_mode: Literal["auto", "on", "off"] = Field(
        default="auto",
        description="'auto': tự nhận diện ý định Google; 'on': luôn bật Google tools nếu đã OAuth; 'off': tắt.",
    )
    ephemeral_privacy: bool = Field(
        default=False,
        description="Không lưu lượt hội thoại này vào PostgreSQL chat_turns.",
    )

    @field_validator("query")
    @classmethod
    def validate_non_whitespace_query(cls, v: str) -> str:
        stripped = v.strip()
        if len(stripped) < 2:
            raise ValueError("Câu hỏi phải có ít nhất 2 ký tự không phải khoảng trắng")
        return stripped


class ChatAttachmentCitation(BaseModel):
    """Nguồn là tài liệu đính kèm riêng trong phiên chat (không phải kho tri thức tenant)."""
    attachment_id: uuid.UUID
    file_name: str
    chunk_id: uuid.UUID
    score: float


class ChatQueryResponse(BaseModel):
    """Schema phản hồi câu trả lời hoàn chỉnh kèm chunks đã truy xuất, trích dẫn và thống kê nén token."""
    answer: str
    query: str
    session_id: uuid.UUID
    retrieved_chunks: List[SearchResultItem] = []
    citations: List[ChatCitation]
    attachment_sources: List[ChatAttachmentCitation] = []
    tokens_used: int
    compression_stats: Dict[str, Any]
    mode: str


class ChatAttachmentResponse(BaseModel):
    """Metadata file đính kèm chat; không trả nội dung/embedding ra API."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    session_id: uuid.UUID
    file_name: str
    title: str
    file_type: str
    file_size_bytes: int
    token_count: int
    chunk_count: int
    status: str
    expires_at: Any
    created_at: Any


class ChatAttachmentListResponse(BaseModel):
    """Danh sách file đính kèm còn hiệu lực của session hiện tại."""
    total: int
    attachments: List[ChatAttachmentResponse]


class ChatHistoryTurn(BaseModel):
    """Một lượt hội thoại đã lưu, đủ trường để xuất dataset RAGAS."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    session_id: uuid.UUID
    query: str
    answer: str
    contexts: List[Dict[str, Any]]
    citations: List[Dict[str, Any]]
    chunk_ids: List[str]
    model_name: Optional[str] = None
    mode: Optional[str] = None
    latency_ms: float
    ttfb_ms: Optional[float] = None
    input_tokens: int
    compressed_tokens: int
    output_tokens: int
    compression_savings_percent: float
    has_attachment: bool = False
    session_memory: Optional[str] = None
    feedback_rating: Optional[str] = None
    created_at: Any


class ChatHistoryResponse(BaseModel):
    """Danh sách lượt hội thoại gần nhất của chính người dùng hiện tại."""
    total: int
    turns: List[ChatHistoryTurn]


class ChatRollbackRequest(BaseModel):
    """Yêu cầu hoàn tác lượt hỏi-đáp gần nhất trong một phiên."""
    session_id: uuid.UUID = Field(..., description="Phiên hội thoại cần hoàn tác lượt cuối")


class ChatRollbackResponse(BaseModel):
    """Kết quả hoàn tác; deleted=false nếu phiên không còn lượt nào."""
    deleted: bool
    turn_id: Optional[uuid.UUID] = None


class ChatFeedbackCreate(BaseModel):
    """Schema gửi đánh giá câu trả lời (Thumbs Up/Down)."""
    query: str = Field(..., description="Câu hỏi ban đầu")
    answer: str = Field(..., description="Câu trả lời của AI")
    rating: str = Field(..., pattern=r"^(THUMBS_UP|THUMBS_DOWN)$", description="'THUMBS_UP' hoặc 'THUMBS_DOWN'")
    comment: Optional[str] = Field(None, max_length=1000, description="Ý kiến đóng góp thêm")


class ChatFeedbackResponse(BaseModel):
    """Schema phản hồi kết quả lưu đánh giá."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    user_id: uuid.UUID
    rating: str
    created_at: Any
