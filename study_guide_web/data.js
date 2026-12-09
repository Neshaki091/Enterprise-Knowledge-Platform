window.EKP_STUDY_DATA = {
  PROJECT_MATRIX: [
    {
      dim: "Mục tiêu & Phạm vi",
      waterbase: "BaaS cho dev (Auth, App, WaterDB NoSQL, RTWaterDB Realtime, Storage, Rule Engine, Analytics).",
      arq: "Nghiên cứu học thuật (Paper AMI 2026): chỉ tập trung First-stage Dense Retrieval (không có Generation LLM, không Multi-Tenant, không Auth).",
      ekp: "Nền tảng SaaS RAG + AI Agent Doanh nghiệp End-to-End (15 bảng, 14 migrations): Ingest -> Hybrid Retrieval -> Context Filter -> Hợp nhất Fast/High ReAct Agent -> Cloud LLM SSE -> Telemetry/RAGAS -> MCP Client/Server."
    },
    {
      dim: "Ngăn xếp Kiến trúc & RAM",
      waterbase: "Microservices (7 Node.js/Express services + Nginx + MongoDB + Redis + RabbitMQ + Socket.io). Đòi hỏi tối thiểu 3–4 GB RAM, 2+ CPU, 20 GB đĩa.",
      arq: "Python API + lõi Rust SIMD (AVX2+FMA, TQ_engine_lib via maturin). Chạy benchmark edge VM 2 vCPU / 2 GB RAM.",
      ekp: "Ultra-Lean Modular Monolith (1 worker FastAPI + PostgreSQL 16 + Nginx = 700 MB cap). Bỏ hoàn toàn Redis/RabbitMQ/Mongo/Qdrant để sống tốt trên 1.0 GB RAM e2-micro ($0)."
    },
    {
      dim: "Cách ly Multi-Tenant & Bảo mật",
      waterbase: "Tách theo appId / API Key trên MongoDB + JSON Rule Engine ở tầng service (rule-services). Báo cáo security.md (12/2025) từng phát hiện thiếu Rate Limit & hardcoded RabbitMQ URL.",
      arq: "Không có (đơn người dùng / tập dữ liệu benchmark chung Wikipedia 5M, HotpotQA, Qasper, TrafficLegal).",
      ekp: "Khóa 2 tầng Fail-Closed: Backend RBAC x Department ACL + PostgreSQL FORCE RLS chạy qua role saas_app (NOSUPERUSER NOBYPASSRLS) & hook after_begin (is_local=true). Brute-force LoginGuard 429 & Refresh Rotation (jti/sid)."
    },
    {
      dim: "Lưu trữ Tệp & Tài liệu",
      waterbase: "Storage Service lưu file vật lý lên ổ đĩa theo appId (path.join(STORAGE_PATH, appId, filename) — security.md từng cảnh báo Path Traversal).",
      arq: "Nạp trước corpus text + vector DPR/E5 xuống đĩa NVMe (~40 GB cho 5M vectors) để đo benchmark.",
      ekp: "Zero Raw Storage: băm SHA-256 + trích raw_text trong RAM rồi hủy ngay byte gốc -> miễn nhiễm Path Traversal & giữ 10 GB đĩa VPS. Tệp tạm chat lưu vector BYTEA TTL 24h tách riêng."
    },
    {
      dim: "Cơ chế Truy xuất Vector (Retrieval)",
      waterbase: "Chủ yếu CRUD/query NoSQL JSON trên WaterDB (MongoDB), chưa xây pipeline Vector Retrieval.",
      arq: "Lõi tự viết Rust SIMD: 4-bit online residual (3-bit scalar + 1-bit QJL sketch) + ITQ rotation + cluster-centric scanning + geometric-margin routing (98.8 QPS trên VM 2 GB).",
      ekp: "Tái sử dụng tư duy mmap trên FAISS tách từng {tenant_id}.index (IndexFlatIP <20k, IVFPQ >=20k, atomic rename + LRU 16 index), kết hợp Sparse PG GIN 'simple' qua RRF k=60 + lọc Department ACL 2 lớp."
    },
    {
      dim: "Nén Ngữ cảnh & LLM Generation",
      waterbase: "Không có LLM RAG (chỉ làm BaaS backend; sau này có demo-chat kết nối lên).",
      arq: "Chủ đích bỏ qua LLM Generation ('downstream generation quality is out of scope' trong README).",
      ekp: "Hierarchical Parent-Child (~200 vs ~1000 tok) + ContextFilterPipeline 3 tầng thuần Python (cap 550 tok, 0 RPM phụ) + Single-call <session_memory> <=300 tok + QuotaManager 30 RPM / 16K TPM."
    },
    {
      dim: "Giao tiếp Realtime & DB Ngoài",
      waterbase: "WebSocket (Socket.io) + Redis Pub/Sub cho RTWaterDB sync.",
      arq: "Chạy batch / single-query benchmark nội bộ hoặc qua Cloudflared edge testbed.",
      ekp: "SSE một chiều (proxy_buffering off) + db.close() trước I/O (60 VU). Hỗ trợ cả MCP Server Zero-Knowledge (PBKDF2 + AES-GCM + SQL Guard) lẫn ReAct MCP Client gắn link ngoài / link repo GitHub (SSRF Guard + HITL token)."
    },
    {
      dim: "Kiểm chứng & Phát hiện Thực nghiệm",
      waterbase: "CI/CD + Postman/Security audit checklist (security.md) để vá sau khi xong tính năng.",
      arq: "Recall@16 (77.12–80.22% Wiki 5M), batch throughput 3.3–5.5x, post-load RSS giảm 14.5–16.9x nhờ mmap.",
      ekp: "91/91 pytest + 59/59 endpoint + IDOR 4/4 + k6 Saturation (v2.6.4) + Auto-Rollback (v2.6.1) + RAGAS HF-100 (93.53% -> AR=0.7620) + Eval 4 trụ cột v2.7.1 --mode real (Tool/Schema/Guardrail 100%, Agent RAGAS 1.0/1.0/1.0/1.0 trên VPS)."
    }
  ],

  DIFF_ITEMS: [
    {
      tag: "1. Waterbase (3–4 GB Microservices) -> EKP (1.0 GB Monolith)",
      title: "Cắt bỏ RabbitMQ / Redis / MongoDB / 7 Node Services xuống còn 3 Container",
      vsTitle: "Waterbase (Microservices Node.js + Mongo + Redis + RabbitMQ)",
      standard: "Waterbase chia 7 service riêng (Auth, App, WaterDB, RTWaterDB, Storage, Rule, Analytics) kèm Redis Pub/Sub & RabbitMQ — cần tối thiểu 3–4 GB RAM và 20 GB đĩa.",
      ekp: "EKP gộp về Modular Monolith (1 async worker FastAPI cap 350 MB + Single PostgreSQL 16 cap 300 MB + Nginx 50 MB = 700 MB). Bỏ hoàn toàn Redis/RabbitMQ bằng Token Bucket in-memory & SSE chuẩn HTTP, vận hành ở $0/tháng.",
      codeRef: "waterbase-project/README.md vs docker-compose.registry.yml"
    },
    {
      tag: "2. Bảo mật: Waterbase JSON Rule Engine -> EKP Postgres FORCE RLS",
      title: "Khóa Tenant ở Tầng DB Engine thay vì chỉ tin cậy App Middleware",
      vsTitle: "Waterbase (appId + Rule Engine JSON + MongoDB)",
      standard: "Waterbase cô lập dữ liệu bằng appId trong từng request + JSON Rule Engine ở rule-services. Nếu code controller ở 1 service lỡ thiếu check appId (hoặc bị Path Traversal), DB/Disk không tự cản được.",
      ekp: "EKP dùng Phòng thủ 2 lớp Fail-Closed: Backend RBAC x Department ACL + PostgreSQL FORCE RLS bắt buộc kết nối bằng role saas_app (NOSUPERUSER NOBYPASSRLS) và SQLAlchemy after_begin set_config(..., is_local=true) chống nhiễm chéo connection pool.",
      codeRef: "waterbase/security.md vs backend/app/core/database.py, migration 0012"
    },
    {
      tag: "3. Vá trực tiếp 3 lỗ hổng từ Waterbase security.md",
      title: "Rate Limit + Zero Raw Storage (miễn nhiễm Path Traversal) + Strict ENV",
      vsTitle: "Bài học Audit từ Waterbase (security.md 12/2025)",
      standard: "Trong security.md của Waterbase từng ghi nhận: thiếu Rate Limiting ở /owners/login, lỗi Path Traversal ở path.join(STORAGE_PATH, appId, filename), và hardcoded RabbitMQ URI trong code.",
      ekp: "EKP bịt cả 3 ngay từ thiết kế gốc: (1) LoginGuard khóa 429 Retry-After: 300s + TokenBucket RPM/TPM; (2) Zero Raw Storage hủy byte gốc sau SHA-256 nên không có đọc file đĩa bằng path.join; (3) Fail-closed config cấm fallback secret mặc định.",
      codeRef: "waterbase/security.md vs document_service.py, security.py"
    },
    {
      tag: "4. ARQ-RAG (2 GB Retrieval-Only) -> EKP (1 GB End-to-End SaaS)",
      title: "Mang triết lý mmap từ ARQ-RAG lên Production SaaS đa khách thuê",
      vsTitle: "ARQ-RAG (Rust SIMD + ITQ + 4-bit Online Quantization)",
      standard: "ARQ-RAG tự viết lõi Rust AVX2 (lượng tử hóa 4-bit + QJL sketch + ITQ rotation + cluster scanning) đạt 98.8 QPS trên VM 2 GB RAM, nhưng là research retrieval-only cho tập corpus tĩnh, không auth/tenant/LLM.",
      ekp: "EKP cũng dùng cơ chế mmap để tránh tràn RAM Heap (rút xuống hẳn 1.0 GB RAM), nhưng bọc quanh Multi-tenant: mỗi {tenant_id}.index riêng (FlatIP <20k -> IVFPQ >=20k), ghi atomic .tmp + os.replace(), LRU 16 index và lọc Department ACL 2 lớp.",
      codeRef: "ARQ-RAG/TQ_engine_lib vs backend/app/services/faiss_service.py"
    },
    {
      tag: "5. Hybrid FTS & Generation Budget (Phần ARQ-RAG bỏ ngoài scope)",
      title: "Child->Parent Chunking + Hybrid RRF GIN 'simple' + Bộ lọc 3 Tầng",
      vsTitle: "ARQ-RAG (Dense First-Stage Retrieval thuần túy)",
      standard: "ARQ-RAG chỉ đánh giá Dense Recall@16 và khẳng định downstream generation & lexical code search nằm ngoài phạm vi paper.",
      ekp: "EKP giải quyết bài toán Generation thực tế dưới trần 30 RPM / 16K TPM: tách Child (~200 tok) để embed nhưng nạp Parent (~1000 tok) cho LLM; trộn FAISS Dense (0.6) + PG GIN 'simple' (0.4) bằng RRF k=60 để bắt mã INV-2024; qua 3 tầng ContextFilterPipeline (550 tok, 0 RPM thừa).",
      codeRef: "search_service.py, rrf_service.py, context_filter.py"
    },
    {
      tag: "6. Chat Attachments & Single-Call Memory (Độc quyền của EKP)",
      title: "<session_memory> (0 RPM thừa) + Tệp tạm BYTEA tách khỏi FAISS công ty",
      vsTitle: "Chatbot RAG thông thường / Waterbase Storage",
      standard: "Thường nhồi lịch sử Q/A thô (500-1500 tok) hoặc gọi LLM phụ để tóm tắt (+100% RPM). File người dùng tải lên lúc chat nếu đưa vào kho vector chung sẽ khó dọn TTL và dễ lộ chéo.",
      ekp: "EKP ép LLM tự xuất <session_memory> (<=300 tok) ở cuối câu trả lời và bóc qua SessionMemoryStreamFilter (tốn 0 RPM thêm). File đính kèm phiên chat (TTL 24h, <=8 MB) lưu vector float32 vào cột BYTEA Postgres, tìm cosine bằng NumPy trong RAM và tự loại khỏi RAGAS.",
      codeRef: "chat_service.py, chat_attachment_service.py, migration 0011"
    },
    {
      tag: "7. Zero-Knowledge MCP & Giải phóng Pool 60 VU (v2.6.4)",
      title: "await db.close() trước Embedding I/O + Mã hóa DSN không biết Tenant Secret",
      vsTitle: "Backend Async thông thường / Server-held DB Credentials",
      standard: "Giữ Depends(get_db) suốt request khiến 42-60 VU Search làm kẹt 15 connection Postgres (IDLE IN TRANSACTION -> chết luôn /auth/login HTTP 500). Server giữ khóa giải mã DB ngoài bằng .env.",
      ekp: "EKP gọi await db.close() trả pool NGAY TRƯỚC khi chờ Google Embedding API + cổng _MAX_INFLIGHT_SEARCHES = 8. Đồng thời MCP mã hóa DSN ngoài bằng PBKDF2(100k) + AES-256-GCM từ tenant_secret không lưu DB + SQL AST Guard.",
      codeRef: "search_service.py (v2.6.4), external_db_service.py"
    },
    {
      tag: "8. Tự kiểm chứng khắt khe: RAGAS HF-100 & Chiến tích Sự cố thật",
      title: "Phát hiện nén 93.53% (AR=0.7620) & Sửa lỗi Alembic 38 ký tự / TOCTOU",
      vsTitle: "Benchmark Retrieval (ARQ-RAG) vs End-to-End Audit (EKP)",
      standard: "ARQ-RAG đo Recall@k/QPS của retrieval; Waterbase dùng audit tay sau khi xong. Cả hai chưa kiểm chứng bẫy nén ngữ cảnh làm rơi đáp án khi LLM trả lời.",
      ekp: "Ngoài k6 saturation, EKP chạy RAGAS 100 câu HuggingFace và phát hiện: dù CP=0.9350 & CR=0.9385, ContextFilter nén tới 93.53% (đỉnh 98.9%) gây 13/100 từ chối oan -> AR=0.7620. Đồng thời chứng minh thực tế Auto-Rollback v2.6.1 (Alembic 38>32 ký tự) & bắt lỗi TOCTOU duplicate=8 (7/8 HTTP 500).",
      codeRef: "ragas_hf100_week1.json, ingest_duplicate_week1.json, history.md"
    },
    {
      tag: "9. EKP v2.7.0–v2.7.1: AI Agent Loop thuần Python & Auto GitHub Repo Link",
      title: "Hợp nhất Chat effort=fast|high + ReAct MCP Client (Zero LangChain) + SSRF/HITL",
      vsTitle: "Framework nặng (LangChain/CrewAI) hoặc tách rời Chat vs Agent",
      standard: "Cài LangChain/CrewAI làm phình RAM/image trên 1 GB RAM và khó ép QuotaManager theo từng bước LLM; dán link GitHub repo vào ô MCP URL thường lỗi vì web GitHub không nói JSON-RPC.",
      ekp: "EKP tự viết AgentOrchestrator (6 trường trạng thái, <=5 bước, đóng DB pool trước I/O) hợp nhất qua effort=fast (1 bước RAG 1 RPM) vs high; nén observation ngoài 97.3%; parse_github_repo_url() tự chuyển link repo GitHub qua REST + Git Trees fallback (0 PAT nếu public), kèm Async SSRF Guard & HITL write_approval_token.",
      codeRef: "backend/app/agent/orchestrator.py, mcp_client.py, endpoints/agent.py, migration 0013"
    }
  ],

  DIAGRAMS: [
    { file: "fig3_1_architecture.png", title: "Hình 3.1: Kiến trúc tổng thể Hệ thống EKP v2.6.4" },
    { file: "fig3_2_erd_core.png", title: "Hình 3.2: ERD Nhóm Đa khách thuê, ACL & Kho Tri thức (8 bảng)" },
    { file: "fig3_3_erd_ops.png", title: "Hình 3.3: ERD Nhóm Hội thoại, Đính kèm, MCP & Telemetry (6 bảng)" },
    { file: "fig3_4_class_entities.png", title: "Hình 3.4: Class Diagram — Thực thể miền SQLAlchemy 2.0" },
    { file: "fig3_5_class_services.png", title: "Hình 3.5: Class Diagram — Các lớp Dịch vụ lõi Backend" },
    { file: "fig3_6_rag_pipeline.png", title: "Hình 3.6: Pipeline RAG Phân cấp & Bộ lọc Ngữ cảnh 3 Tầng" },
    { file: "fig4_1_seq_auth.png", title: "Hình 4.1 (SD1): Xác thực JWT, Refresh Rotation & Reuse Detection" },
    { file: "fig4_2_seq_ingest.png", title: "Hình 4.2 (SD2): Nạp Tài liệu Zero Raw Storage & Bù trừ FAISS" },
    { file: "fig4_3_seq_rag_sse.png", title: "Hình 4.3 (SD3): Streaming SSE, Giải phóng Pool & Session Memory" },
    { file: "fig4_4_seq_mcp.png", title: "Hình 4.4 (SD4): MCP Zero-Knowledge (AES-GCM) & SQL AST Guard" },
    { file: "fig4_5_seq_cicd.png", title: "Hình 4.5 (SD5): CI/CD Registry & Tự động Rollback trên VPS" }
  ],

  FOUNDATIONS_DATA: [
    {
      id: "F01",
      topic: "MCP Protocol",
      badge: "MCP (Model Context Protocol) — Từ Gốc đến Code EKP",
      title: "1. MCP là gì & Hoạt động thế nào? ('USB-C cho AI Agent')",
      analogy: "Ví dụ dễ hiểu: Trước khi có USB-C, mỗi hãng điện thoại cần 1 dây sạc riêng. Trước khi có MCP, muốn cho ChatGPT/Claude/Cursor đọc Database công ty hay gọi API nội bộ, mỗi AI lại phải viết adapter riêng (bài toán N x M). MCP là chuẩn dây cắm USB-C chung (dựa trên JSON-RPC 2.0): Backend viết 1 MCP Server duy nhất -> mọi AI Client đều cắm vào tự hiểu danh sách Tool và tự gọi được.",
      steps: [
        {
          step: "Bước 1: Handshake (initialize)",
          detail: "AI Client gửi JSON-RPC method='initialize'. Server trả về protocolVersion ('2024-11-05') và capabilities (hỗ trợ tools). Trên HTTP của EKP, initialize/ping là public để bắt tay."
        },
        {
          step: "Bước 2: Tự khám phá (tools/list)",
          detail: "AI Client gọi 'tools/list' kèm Bearer Token. Server giải mã TenantContext rồi trả về TOOLS_REGISTRY gồm tên hàm, mô tả bằng ngôn ngữ tự nhiên & JSON inputSchema để LLM biết cách điền tham số."
        },
        {
          step: "Bước 3: Thực thi có kiểm soát (tools/call)",
          detail: "LLM quyết định chọn tool nào, điền JSON arguments -> Server kiểm tra quyền (Department ACL, top_k max 20, hoặc AES-GCM + SQL AST Guard) rồi trả về mảng content[{type:'text', text:...}]."
        },
        {
          step: "Bước 4: Transport (stdio vs HTTP/SSE)",
          detail: "Tool chạy cục bộ trên máy dev thường dùng stdio (stdin/stdout). Còn SaaS Cloud như EKP dùng HTTP POST (/api/v1/mcp) kết hợp SSE (/api/v1/mcp/sse phát event: endpoint)."
        }
      ],
      keyDiffs: [
        "MCP vs REST API truyền thống: REST thiết kế cho Frontend/Code đã biết cứng URL & DTO. MCP thiết kế cho LLM tự khám phá tool tại runtime qua JSON Schema và nhận kết quả văn bản tối ưu cho Context Window.",
        "4 Tools nội bộ (server.py) + Kết nối Ngoài (mcp_client.py v2.7.1): Ngoài MCP Server, AgentOrchestrator đóng vai MCP Client kết nối song song tới database_mcp, bất kỳ HTTP MCP Server ngoài nào (lưu bảng external_mcp_servers với AES-256-GCM + FORCE RLS), và tự nhận diện link GitHub repo (https://github.com/owner/repo) sang Read-Only REST Adapter + Git Trees fallback cho repo public không cần PAT.",
        "Bảo mật đa lớp cho MCP: Zero-Knowledge External DB (PBKDF2 100k + AES-256-GCM + SQL Guard SELECT/allowed_tables/LIMIT 50) kết hợp Async SSRF Guard (chặn 169.254.169.254/private IP, cấm redirect), HITL single-use write_approval_token (jti + args_sha256) và bọc <observation untrusted=\"true\"> chống Indirect Prompt Injection."
      ],
      codeLabel: "Xem code thật: EKP backend/app/mcp/server.py & external_db_service.py",
      codeSnippet: `// 1. AI Client gửi POST /api/v1/mcp (tools/call) kèm Authorization: Bearer <token>
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "query_enterprise_db",
    "arguments": { "connector_id": "...", "db_jwt": "...", "tenant_secret": "...", "sql_query": "SELECT id, total FROM invoices" }
  }
}

# 2. mcp.py ép xác thực Fail-Closed trừ public_methods = {"initialize", "ping", "notifications/initialized"}
# 3. external_db_service.py: kiểm tra SQL Read-Only trước khi giải mã DSN trong RAM
if ";" in cleaned.rstrip(";"): raise ValueError("Không cho phép nhiều câu lệnh SQL")
if not re.match(r"^\\s*SELECT\\b", cleaned, re.IGNORECASE): raise ValueError("Chỉ cho phép SELECT")
for tbl in referenced:
    if tbl.lower() not in allowed_lower: raise ValueError(f"Bảng '{tbl}' ngoài allowed_tables")
dsn = cls.decrypt_dsn(connector.encrypted_dsn, connector.encryption_salt, tenant_id, tenant_secret)`
    },
    {
      id: "F02",
      topic: "AI Agent SKILL",
      badge: "AI Agent SKILL — Đừng bao giờ nhầm với MCP!",
      title: "2. AI Agent SKILL là gì & Cơ chế Progressive Disclosure 3 tầng",
      analogy: "Ví dụ dễ hiểu: Nếu MCP là 'đôi tay / bộ chuyển đổi' giúp AI chạm vào máy tính và Database, thì SKILL là 'Cuốn Sổ tay Quy trình Nghề nghiệp (SOP)' dạy AI cách làm việc như một kỹ sư có kinh nghiệm (bước 1 đọc gì, bước 2 chạy script nào, điều kiện nào phải dừng lại). Agent giỏi cần cả Tay (MCP/Tools) lẫn Quy trình (SKILL).",
      steps: [
        {
          step: "Tầng 1: Metadata (~vài chục token/skill)",
          detail: "Khi mở phiên làm việc, Agent CHỈ nạp YAML frontmatter (name + description) của file SKILL.md. Có 20–30 skill cũng không làm phình hay tràn Context Window."
        },
        {
          step: "Tầng 2: Trigger Match -> Đọc SKILL.md",
          detail: "Chỉ khi câu lệnh user khớp với description (ví dụ: viết workflow, deploy plugin, migrate cấu hình), Agent mới đọc toàn bộ nội dung SKILL.md để nắm quy trình từng bước & ràng buộc cấm vi phạm."
        },
        {
          step: "Tầng 3: Nạp Scripts / References khi chạy",
          detail: "Thư mục skill có thể kèm scripts/, references/, examples/. Agent chỉ đọc hoặc thực thi chúng đúng lúc bước quy trình yêu cầu -> tối đa hóa độ chính xác và tiết kiệm token."
        },
        {
          step: "Phân biệt: Rules vs SKILL vs MCP",
          detail: "Rules (như AGENTS.md): Luật cố định luôn bật mọi lúc (cấm cài Redis, bắt buộc RLS). SKILL (SKILL.md): Hướng dẫn quy trình chuyên môn bật khi đúng việc. MCP: Kênh kỹ thuật để gọi hàm/đọc dữ liệu ngoài."
        }
      ],
      keyDiffs: [
        "Tại sao phỏng vấn AI Engineer hay hỏi 'Skill vs MCP'?: Công ty tuyển người build AI Agent rất kỵ ứng viên nhét cả ngàn dòng hướng dẫn vào System Prompt (lãng phí token & loãng chú ý - Lost in the Middle) hoặc nhầm MCP (Tool interface) với Skill (Domain workflow).",
        "Áp dụng thực chiến trong EKP (AGENTS.md): File AGENTS.md đóng vai trò Project Rules bắt buộc Agent giữ 1 GB RAM, Zero Raw Storage, Postgres NOBYPASSRLS, quy trình 4 bước mentor-học viên và quy chuẩn báo cáo endpoint_test_report_<YYYY-MM-DD>.md."
      ],
      codeLabel: "Xem cấu trúc chuẩn một thư mục SKILL & đối chiếu AGENTS.md trong EKP",
      codeSnippet: `my-skill/
├── SKILL.md          # YAML frontmatter (name, description) + Quy trình thực thi
├── scripts/          # Script tự động hóa (chỉ chạy khi cần ở Tầng 3)
└── references/       # Tài liệu tra cứu chuyên sâu (chỉ đọc khi cần)

--- Trích YAML Frontmatter của SKILL.md (Nạp sẵn Tầng 1) ---
name: run-workflow
description: How to write and run a dynamic workflow script... Use when a task splits into many pieces.

--- Trích Project Rule trong AGENTS.md (Luôn hiệu lực mọi lúc) ---
1. Ràng buộc RAM 1.0 GB (GCP e2-micro): FastAPI 1 async worker, không cài Redis/Celery/MinIO.
6. Bảo mật Fail-Closed & RLS: DB_RLS_ENABLED=true, role saas_app NOSUPERUSER / NOBYPASSRLS.`
    },
    {
      id: "F03",
      topic: "CI/CD Pipeline",
      badge: "CI/CD Thực Chiến — EKP vs Waterbase",
      title: "3. CI/CD trong Dự án triển khai như thế nào? (Build Registry & Auto-Rollback)",
      analogy: "Ví dụ dễ hiểu: CI (Continuous Integration) giống 'cổng kiểm định chất lượng ở nhà máy' — mỗi lần dev đẩy code lên Git, GitHub Actions tự dựng môi trường sạch, chạy pytest + build React để chắc chắn không ai làm hỏng nhánh main. CD (Continuous Deployment) giống 'xe chở container niêm phong' — đóng gói sẵn image mang số phiên bản, đưa lên VPS thay container cũ, đứng canh cổng /health 120s và tự lùi về xe cũ nếu nổ lỗi.",
      steps: [
        {
          step: "Giai đoạn 1 — CI Gate (.github/workflows/ci.yml)",
          detail: "Kích hoạt tự động khi push lên main/develop hoặc PR vào main. Chạy song song: (1) Python 3.12 + pytest backend/tests -v; (2) Node 22 + npm ci + npm run build cho React SPA."
        },
        {
          step: "Giai đoạn 2 — Build & Tag Bất biến (build.yml)",
          detail: "Build trên GitHub Runner (KHÔNG build trên VPS 1 GB RAM vì sẽ OOM!). Đọc APP_VERSION trong version.py, cấm tag ':latest', kiểm tra Docker Hub API chống ghi đè tag cũ, rồi push ekp-backend & ekp-nginx."
        },
        {
          step: "Giai đoạn 3 — SSH Deploy An toàn (deploy_vps.sh)",
          detail: "GitHub Runner validate host/path, kiểm tra VPS SSH key, đặt trap on_exit khôi phục IMAGE_TAG trong .env nếu lỗi, khóa flock /tmp/ekp-deploy.lock, check ổ đĩa >= 512 MB, chạy docker compose pull & up -d (cấm tuyệt đối down -v)."
        },
        {
          step: "Giai đoạn 4 — Health Gate 120s & Scheduled Ops",
          detail: "Chờ wait_health 120s yêu cầu HTTP JSON '\"status\":\"healthy\"' (tránh bẫy SPA trả HTML 200 ở v2.3.3). Nếu fail -> tự tag ảnh cũ thành :rollback-<time> và khôi phục. Ngoài ra phase3-ux-sim.yml (:17) & load-tests.yml (:23) chạy định kỳ ngoài VPS."
        }
      ],
      keyDiffs: [
        "So sánh EKP vs Waterbase CI/CD (.github/workflows/ci.yml & deploy-prod.yml): Waterbase chạy matrix test 7 Node microservices, rồi trên production server chạy mongodump -> git checkout $VERSION -> 'docker-compose up -d --build --force-recreate --no-deps' (build trực tiếp trên server!).",
        "Nâng cấp ở EKP: (1) Tách hẳn bước Docker Build sang GitHub Runner để VPS 1 GB RAM không bao giờ hết RAM; (2) Thay tag rời bằng Immutable Version từ APP_VERSION; (3) Thêm flock lock + Auto-Rollback + check body JSON 'healthy' + cron phút lẻ (:17, :23) né nghẽn hàng đợi GitHub."
      ],
      codeLabel: "Xem code thật: EKP deploy/registry/deploy_vps.sh & build.yml vs Waterbase deploy-prod.yml",
      codeSnippet: `# --- EKP: deploy/registry/deploy_vps.sh (Tự Rollback & Bảo toàn Volume) ---
flock -n 9 || fail "Một tiến trình deploy khác đang chạy (lock /tmp/ekp-deploy.lock)"
[ "$TARGET_TAG" != "latest" ] || fail "Production không dùng tag 'latest'"
if ! wait_health "$HEALTH_TIMEOUT_SECONDS"; then   # 120s chờ '{"status":"healthy"}'
    fail_deploy "HEALTH CHECK THẤT BẠI"            # Gọi rollback_previous() về ảnh cũ
fi
# LƯU Ý: Rollback image KHÔNG rollback migration CSDL -> migration phải tương thích ngược!

# --- Waterbase: .github/workflows/deploy-prod.yml (Build ngay trên server) ---
docker-compose exec -T mongo mongodump --out=$BACKUP_DIR
git checkout $VERSION && docker-compose up -d --build --force-recreate --no-deps
curl -f https://api.waterbase.click/health || exit 1`
    },
    {
      id: "F04",
      topic: "Đọc Code Thực Tế",
      badge: "Code Walkthrough — Mở Đúng 6 File Lõi của 3 Dự Án",
      title: "4. Bản đồ Đọc Code Thực Tế: Waterbase vs ARQ-RAG vs EKP (Đọc trong 15 phút)",
      analogy: "Khi nhà tuyển dụng hỏi sâu vào code ('Em viết phần này bằng cấu trúc gì?'), bạn không cần nhớ 100 file. Chỉ cần nắm đúng 6 file xương sống dưới đây — đọc theo luồng Request đi vào hệ thống — là trả lời sắc bén mọi câu hỏi chi tiết.",
      steps: [
        {
          step: "Waterbase: storage.controller.js & rule.controller.js",
          detail: "storage.controller.js:116 dùng path.join(STORAGE_PATH, appId, filename) + res.sendFile -> nguồn gốc lỗi Path Traversal ở security.md. rule.controller.js lọc ownerId ở Mongoose/Controller -> cô lập tầng ứng dụng."
        },
        {
          step: "ARQ-RAG: quantizer.py, tq_bridge.py & backend/main.py",
          detail: "TQEngine (quantizer.py) giữ bits=4 => sq_bits=3 + 1 bit QJL + ma trận trực giao get_orthogonal_matrix. tq_bridge.py gọi PyO3 Rust SIMD (tq_unified_search). main.py dùng DynamicBatcher gom 16–32 câu mỗi 0.5–1.0s theo (user_id, session_id, scope, mode)."
        },
        {
          step: "EKP Tenancy: backend/app/core/database.py",
          detail: "@event.listens_for(Session, 'after_begin') bắn set_config('app.current_tenant', ..., true) đầu MỌI transaction (kể cả sau commit giữa request) + verify_rls_database_role() từ chối boot nếu role là SUPERUSER/BYPASSRLS."
        },
        {
          step: "EKP Search, MCP & Agent Loop (v2.7.1): search_service.py, mcp_client.py & orchestrator.py",
          detail: "search_service.py chạy song song FAISS mmap + PG GIN 'simple' và đóng db.close() trước Embedding. orchestrator.py giữ đúng 6 trường ReAct, đóng DB pool trước LLM I/O, nén observation (97.3%) & gọi QuotaManager mỗi bước; mcp_client.py có Async SSRF Guard, HITL write_approval_token và parse_github_repo_url() fallback Git Trees."
        }
      ],
      keyDiffs: [
        "Mẹo trả lời khi bị hỏi sâu: Luôn nói theo mô hình 3 bước: (1) File nào nhận request -> (2) Rủi ro kỹ thuật/nút thắt nào xảy ra -> (3) Dòng code nào trong file giải quyết nó.",
        "Ví dụ chuẩn: 'Ở search_service.py, em dùng to_tsvector(\"simple\") thay vì \"english\" để không cắt đuôi hay làm biến dạng mã hóa đơn INV-2024 và từ tiếng Việt; đồng thời gọi await db.close() trước khi chờ Google Embedding API để không giữ IDLE IN TRANSACTION làm sập pool ở 60 VU'."
      ],
      codeLabel: "Đối chiếu 3 đoạn code xương sống trực tiếp từ 3 repo",
      codeSnippet: `// [1. Waterbase] storage.controller.js:116 — Lưu đĩa theo path.join (dễ Path Traversal nếu thiếu validate)
const filePath = path.join(STORAGE_PATH, appId, filename);
res.sendFile(path.resolve(filePath));

# [2. ARQ-RAG] backend/main.py — DynamicBatcher gom batch gọi Rust SIMD
key = (item[0]['user_id'], item[0]['session_id'], item[0].get('scope', 'both'), item[0].get('mode', 'balance'))
# quantizer.py: self.sq_bits = bits - 1  # 4-bit = 3-bit Scalar Quantizer + 1-bit QJL sketch

# [3. EKP] backend/app/core/database.py — Gắn RLS GUC cục bộ cho mọi transaction (kể cả sau commit)
@event.listens_for(Session, "after_begin")
def _apply_rls_on_transaction_begin(session, transaction, connection):
    connection.exec_driver_sql(
        "SELECT set_config('app.current_tenant', ..., true), set_config('app.rls_bypass', ..., true)"
    )`
    }
  ],

  MCQ_QUESTIONS: [
    {
      id: "M01",
      category: "Waterbase vs EKP",
      question: "So với kiến trúc Microservices của Waterbase (7 Node.js services + MongoDB + Redis + RabbitMQ cần 3–4 GB RAM), tại sao EKP lại chuyển sang Modular Monolith 3 container (700 MB cap)?",
      options: [
        "Vì Python không làm được Microservices hay kết nối Redis",
        "Vì mục tiêu vận hành $0/tháng trên GCP e2-micro (1.0 GB RAM): gộp về 1 async worker FastAPI (350M) + Postgres 16 (300M) + Nginx (50M) giúp triệt tiêu RAM nền của Redis/RabbitMQ/Mongo và dành ~300 MB cho OS & FAISS mmap",
        "Vì Docker Compose chỉ cho chạy tối đa 3 container",
        "Vì EKP không cần xử lý bất đồng bộ hay giới hạn tốc độ"
      ],
      answer: 1,
      explanation: "Waterbase cần tối thiểu 3–4 GB RAM (README Waterbase line 266) để nuôi 7 service Node.js + MongoDB + Redis + RabbitMQ. Khi bài toán đổi sang hạ tầng $0 (1.0 GB RAM e2-micro), EKP bỏ toàn bộ Redis/RabbitMQ/Mongo, dùng 1 worker FastAPI giữ TokenBucket in-memory và PostgreSQL 16 kiêm GIN FTS.",
      whyOthersWrong: "A & C sai kỹ thuật; D sai vì EKP vẫn xử lý async + TokenBucket RPM/TPM đầy đủ nhưng đặt in-memory trên 1 worker."
    },
    {
      id: "M02",
      category: "Waterbase vs EKP",
      question: "Báo cáo security.md của Waterbase từng phát hiện lỗ hổng Path Traversal nghiêm trọng ở Storage Service (path.join(STORAGE_PATH, appId, filename)). EKP loại bỏ triệt để nguy cơ này bằng thiết kế nào?",
      options: [
        "Chỉ đổi tên thư mục sang UUID và tiếp tục giữ file PDF gốc trên đĩa",
        "Áp dụng Zero Raw Storage: đọc upload trong RAM (<= 25 MB), parse văn bản + tính SHA-256 rồi hủy ngay byte gốc; không phục vụ đọc file nhị phân từ đường dẫn đĩa theo tên file user gửi",
        "Tất cả file tải lên được gửi thẳng qua RabbitMQ sang MinIO",
        "Tắt tính năng upload tài liệu hoàn toàn"
      ],
      answer: 1,
      explanation: "Trong Waterbase Storage Service, việc lưu file vật lý lên đĩa theo tên/đường dẫn đã tạo ra rủi ro Path Traversal (../../../etc/passwd) và ngốn đĩa 20 GB. EKP hủy bỏ hoàn toàn tệp gốc ngay sau khi trích xuất raw_text + SHA-256 -> vừa chống Path Traversal tận gốc, vừa bảo vệ đĩa 10 GB của e2-micro.",
      whyOthersWrong: "A vẫn lưu file thô nhạy cảm và tốn đĩa; C & D không thuộc thiết kế EKP."
    },
    {
      id: "M03",
      category: "Waterbase vs EKP",
      question: "Điểm yếu bảo mật nào từng có trong Waterbase (security.md) đã được EKP khắc phục ngay từ nền tảng bằng LoginGuard và cấu hình fail-closed?",
      options: [
        "Thiếu Rate Limiting trên endpoint đăng nhập (/owners/login) và hardcoded RabbitMQ credentials trong code",
        "Waterbase dùng PostgreSQL còn EKP dùng MongoDB",
        "Waterbase không dùng JWT còn EKP dùng Cookie Session không cần JWT",
        "Waterbase không có React Dashboard"
      ],
      answer: 0,
      explanation: "Theo waterbase/security.md, Waterbase từng thiếu rate limit (dễ brute-force) và hardcode AMQP password trong auth-services/server.js. EKP cài sẵn LoginGuard (429 Retry-After=300s), QuotaManager TokenBucket, và config fail-closed bắt buộc ENV.",
      whyOthersWrong: "Ngược lại: Waterbase dùng MongoDB, cả hai đều dùng JWT và React + Vite + Vercel!"
    },
    {
      id: "M04",
      category: "Waterbase vs EKP",
      question: "Giữa cách phân quyền Multi-Tenant của Waterbase (appId + JSON Rule Engine ở ứng dụng) và EKP (RBAC/ACL + PostgreSQL FORCE RLS), đâu là điểm nâng cấp bảo mật lớn nhất của EKP?",
      options: [
        "EKP không cần kiểm tra JWT ở API vì đã có PostgreSQL",
        "EKP khóa cô lập ở TẦNG CƠ SỞ DỮ LIỆU bằng FORCE ROW LEVEL SECURITY kết hợp role saas_app (NOSUPERUSER NOBYPASSRLS) và after_begin (is_local=true) — dù lập trình viên có quên WHERE tenant_id trong SQL thì Postgres vẫn chặn",
        "Waterbase không hỗ trợ phân quyền theo role",
        "EKP tạo hẳn 1 server VPS riêng cho mỗi doanh nghiệp"
      ],
      answer: 1,
      explanation: "Trong Waterbase, Rule Engine JSON bảo vệ ở tầng service Node.js nhưng MongoDB bên dưới không cưỡng chế Row-Level Security gắn biến giao dịch. EKP bổ sung Defense-in-Depth: ngay cả khi code SQL tầng ORM bị thiếu lọc tenant_id, PostgreSQL vẫn chặn ở cấp hàng qua app.current_tenant (miễn là chạy đúng role saas_app phi đặc quyền).",
      whyOthersWrong: "EKP vẫn check JWT + Department ACL ở API (không bỏ tầng App); và dùng Shared DB chứ không dựng VPS riêng."
    },
    {
      id: "M05",
      category: "ARQ-RAG vs EKP",
      question: "Sự khác biệt lớn nhất về PHẠM VI (Scope) giữa ARQ-RAG (ARQ-RAG-turboquant-main) và EKP v2.6.4 là gì?",
      options: [
        "ARQ-RAG là hệ thống nghiên cứu First-Stage Dense Retrieval thuần túy (Rust SIMD 4-bit + QJL + ITQ, out of scope cho Generation & Multi-tenant), còn EKP là SaaS RAG End-to-End đa khách thuê hoàn chỉnh tới khâu Generation, SSE, Auth/RLS và MCP",
        "ARQ-RAG dùng LLM Gemma 4 còn EKP chỉ làm benchmark Wikipedia 5M",
        "Cả hai đều là thư viện Rust thuần không có Web UI",
        "ARQ-RAG dùng MongoDB còn EKP dùng Milvus"
      ],
      answer: 0,
      explanation: "README của ARQ-RAG ghi rõ: 'This repository reproduces the first-stage retrieval experiments... It is NOT an end-to-end RAG generation system; downstream generation quality is out of scope'. Còn EKP xây trọn vẹn SaaS sản phẩm thật từ React UI, Auth, Upload, Hybrid Search, Context Filter, Gemini LLM, Streaming SSE, MCP tới CI/CD.",
      whyOthersWrong: "B đảo ngược hai dự án; C & D hoàn toàn sai thực tế mã nguồn."
    },
    {
      id: "M06",
      category: "ARQ-RAG vs EKP",
      question: "ARQ-RAG và EKP đều tối ưu cho máy chủ ít RAM nhờ cơ chế chung nào, và cách hiện thực khác nhau ra sao?",
      options: [
        "Đều dùng Qdrant trên Kubernetes",
        "Đều dựa trên mmap (ánh xạ trang nhớ từ đĩa tránh tràn RAM Heap) và phân cụm IVF/lượng tử hóa: ARQ-RAG tự viết lõi Rust SIMD 4-bit (3-bit scalar + 1-bit QJL) trên VM 2 GB đạt 98.8 QPS, còn EKP dùng FAISS mmap/IVFPQ cô lập theo từng file {tenant_id}.index trên VPS 1.0 GB",
        "Đều nén toàn bộ vector vào Redis Cache",
        "Đều tắt hoàn toàn Vector Search và chỉ chạy Regex"
      ],
      answer: 1,
      explanation: "ARQ-RAG chứng minh thực nghiệm mmap giảm working-set RSS 14.5–16.9x (đạt ~602 MB RSS trên 2 GB VM với lõi Rust SIMD AVX2). Kế thừa triết lý đó xuống VPS 1.0 GB RAM, EKP chọn FAISS mmap (IO_FLAG_MMAP / MMAP_IFC) với _write_index_atomic và LRU cache 16 index tách biệt từng doanh nghiệp.",
      whyOthersWrong: "Cả hai đều không dùng Qdrant hay Redis cho vector, và đều lấy Vector Retrieval làm lõi."
    },
    {
      id: "M07",
      category: "ARQ-RAG vs EKP",
      question: "Tại sao trong EKP, tìm kiếm thuần Dense (như ARQ-RAG đánh giá trên DPR/E5) vẫn chưa đủ cho tài liệu doanh nghiệp và EKP đã bổ sung gì?",
      options: [
        "Vì tài liệu doanh nghiệp chứa nhiều mã hiệu chính xác (INV-2024, ISO9001, v2.6.4) dễ bị mất trong vector, nên EKP chạy song song Dense FAISS (0.6) + Sparse PostgreSQL GIN to_tsvector('simple') (0.4) rồi trộn bằng RRF k=60",
        "Vì FAISS không tìm được câu hỏi tiếng Anh",
        "Vì EKP thay thế hoàn toàn vector bằng LIKE %query%",
        "Vì EKP dùng geometric-margin routing giống hệt ARQ-RAG"
      ],
      answer: 0,
      explanation: "Trong search_service.py & rrf_service.py: Dense embedding hiểu ngữ nghĩa nhưng yếu khi khớp chính xác số hợp đồng hay mã lỗi, còn PostgreSQL GIN 'simple' (tránh stemming làm gãy tiếng Việt/mã hiệu) bắt cực nhanh (~0.2 ms ở v2.3.2). RRF k=60 hợp nhất hai thang điểm khác nhau mà không cần chuẩn hóa điểm gốc.",
      whyOthersWrong: "SQLite chỉ dùng ILIKE làm fallback test local, còn Postgres chạy GIN FTS; geometric-margin routing nằm ở ARQ-RAG, không phải EKP."
    },
    {
      id: "M08",
      category: "1 GB RAM & Infra",
      question: "Làm thế nào FaissService của EKP vừa giữ được cache nhanh trên 1 worker vừa không bao giờ làm hỏng file .index của một tenant khi đang ghi vector mới?",
      options: [
        "Ghi trực tiếp đè lên file .index đang mở",
        "Dùng khóa riêng từng tenant (_tenant_locks), ghi ra file .{uuid}.tmp rồi os.replace() (atomic), và cache LRU tối đa 16 index theo cặp (mtime_ns, size)",
        "Restart toàn bộ container Docker sau mỗi lần upload",
        "Lưu vào RabbitMQ queue để xử lý tuần tự"
      ],
      answer: 1,
      explanation: "Xem faiss_service.py: _write_index_atomic đảm bảo quá trình đọc mmap không bao giờ đọc phải file ghi dở; đồng thời _index_cache kiểm tra (mtime_ns, size) nên ngay khi file mới được os.replace, truy vấn kế tiếp tự nạp bản cập nhật mà không đọc thừa khi file chưa đổi.",
      whyOthersWrong: "Ghi đè trực tiếp dễ làm hỏng định dạng nhị phân khi tiến trình ngắt giữa chừng."
    },
    {
      id: "M09",
      category: "1 GB RAM & Infra",
      question: "Cả Waterbase và EKP đều triển khai React SPA lên Vercel, còn API đứng trên VPS. Lợi ích quyết định của việc tách Origin này đối với GCP e2-micro của EKP là gì?",
      options: [
        "Vì GCP không hỗ trợ HTTP",
        "Triệt tiêu hoàn toàn lưu lượng egress của bundle JS/CSS/font khỏi trần miễn phí 1 GB/tháng của GCP (egress API + SSE thực đo chỉ ~12.04 MB/tháng cho mô phỏng 100 user)",
        "Vì Vercel tự chạy luôn FastAPI backend miễn phí",
        "Để tránh phải cấu hình TLS trên Nginx"
      ],
      answer: 1,
      explanation: "Trên GCP Always Free, lưu lượng ra Internet (egress) chỉ miễn phí 1 GB/tháng. Tách frontend tĩnh sang Vercel CDN giúp băng thông VPS chỉ phục vụ JSON nhỏ và stream SSE.",
      whyOthersWrong: "Nginx trên VPS vẫn cấu hình Certbot Let's Encrypt TLS đầy đủ cho API."
    },
    {
      id: "M10",
      category: "1 GB RAM & Infra",
      question: "Cấu hình PostgreSQL trên container 300 MB đặt max_connections=20. Vậy SQLAlchemy AsyncEngine ở v2.6.4 đặt pool_size và max_overflow là bao nhiêu?",
      options: [
        "pool_size=20, max_overflow=10",
        "pool_size=12, max_overflow=6 (tối đa 18 kết nối < 20), pool_timeout=15",
        "pool_size=2, max_overflow=0",
        "pool_size=100, max_overflow=20"
      ],
      answer: 1,
      explanation: "12 + 6 = 18 < 20 (database.py), luôn chừa tối thiểu 2 slot cho healthcheck, migration hoặc quản trị khẩn cấp trên Postgres.",
      whyOthersWrong: "Vượt 20 sẽ bị PostgreSQL từ chối với lỗi too many clients."
    },
    {
      id: "M11",
      category: "Multi-Tenant & Security",
      question: "Tại sao trong PostgreSQL, bật ENABLE ROW LEVEL SECURITY và FORCE ROW LEVEL SECURITY vẫn bị vô hiệu hóa nếu chuỗi kết nối đang dùng user 'postgres'?",
      options: [
        "Vì PostgreSQL miễn phí không hỗ trợ RLS",
        "Vì user có quyền SUPERUSER hoặc BYPASSRLS mặc định đi xuyên qua mọi chính sách RLS; EKP khắc phục bằng role saas_app (NOSUPERUSER NOBYPASSRLS) và check verify_rls_database_role() lúc boot",
        "Vì RLS chỉ hoạt động với MongoDB",
        "Vì Python asyncpg tự tắt RLS"
      ],
      answer: 1,
      explanation: "Đây là cạm bẫy kinh điển của PostgreSQL RLS (AGENTS.md mục 3.7 & init_db_app_role.sh). EKP biến kiểm tra này thành fail-closed lúc khởi động để không bao giờ chạy production với quyền superuser.",
      whyOthersWrong: "A, C, D đều sai về đặc tả của PostgreSQL 16."
    },
    {
      id: "M12",
      category: "Multi-Tenant & Security",
      question: "Tại sao file database.py của EKP gắn app.current_tenant qua sự kiện @event.listens_for(Session, 'after_begin') cùng set_config(..., is_local=true)?",
      options: [
        "Để biến tự động xóa sau COMMIT/ROLLBACK (tránh rò dữ liệu sang tenant sau khi connection quay về QueuePool), và tự động gắn lại nếu trong cùng 1 HTTP request có lệnh commit giữa chừng rồi query tiếp",
        "Để tăng kích thước gói tin mạng",
        "Để vô hiệu hóa transaction",
        "Để lưu mật khẩu user vào SQL"
      ],
      answer: 0,
      explanation: "is_local=true bảo vệ QueuePool khỏi nhiễm chéo giữa các request khác tenant; còn hook after_begin bảo vệ các flow gọi db.commit() rồi tiếp tục refresh/SELECT trong cùng một request API.",
      whyOthersWrong: "Dùng is_local=false (biến cấp session) mới chính là nguyên nhân rò rỉ pool nguy hiểm."
    },
    {
      id: "M13",
      category: "Multi-Tenant & Security",
      question: "Trong Refresh Token Rotation của EKP, nếu Refresh Token cũ đã bị thu hồi (jti nằm trong revoked_tokens) bất ngờ được gửi lại, server làm gì?",
      options: [
        "Cấp Access Token mới cho request đó",
        "Phát hiện Token Reuse và lập tức thu hồi TOÀN BỘ họ phiên (sid), buộc người dùng hợp lệ lẫn kẻ tấn công đều phải đăng nhập lại",
        "Chỉ trả HTTP 200 rỗng",
        "Bỏ qua và xóa bảng documents"
      ],
      answer: 1,
      explanation: "Reuse detection theo họ phiên sid ngăn kẻ đánh cắp token tiếp tục duy trì quyền truy cập song song sau khi nạn nhân đã xoay vòng token.",
      whyOthersWrong: "Nếu không thu hồi cả họ sid, kẻ tấn công vẫn giữ được cặp token mới nhất nếu nó là người refresh trước."
    },
    {
      id: "M14",
      category: "Multi-Tenant & Security",
      question: "Vì file FAISS tách theo tenant_id (chứ không tách theo phòng ban), SearchService làm sao đảm bảo nhân viên phòng Kỹ thuật không thấy chunk của phòng Tài chính?",
      options: [
        "Nhờ LLM tự đoán xem user thuộc phòng nào rồi tự lọc ở prompt",
        "Mở rộng candidate_k = top_k * 10 khi gọi FaissService.search_mmap nếu user bị giới hạn phòng ban, sau đó bước ánh xạ faiss_id -> DocumentChildChunk JOIN Document áp dụng apply_document_department_scope để cắt bỏ doc ngoài phòng ban",
        "Không lọc được ở Search mà chỉ ẩn trên giao diện React",
        "Xóa tạm các vector phòng khác trước mỗi lần tìm kiếm"
      ],
      answer: 1,
      explanation: "Xem search_service.py lines 148-174: Lọc ở câu SQL JOIN + mở rộng ứng viên top_k * 10 trước lọc vừa đảm bảo an toàn fail-closed (kết hợp RLS), vừa tránh mất sạch kết quả nếu Top-K đầu rơi vào tài liệu phòng ban khác.",
      whyOthersWrong: "Ẩn ở frontend hoặc giao cho LLM tự lọc là sai hoàn toàn nguyên tắc bảo mật."
    },
    {
      id: "M15",
      category: "RAG & Context Filter",
      question: "Khác với ARQ-RAG chỉ giữ vector ở cấp chunk cố định cho Dense retrieval, EKP sử dụng Hierarchical Parent–Child Chunking nhằm giải quyết mâu thuẫn gì?",
      options: [
        "Tìm kiếm chính xác theo Child Chunk (~200 token, overlap 40) để tránh 'loãng vector' (Semantic Dilution), nhưng trả về cả Parent Chunk (~1.000 token) để LLM có đủ điều kiện & ngoại lệ xung quanh",
        "Để tăng gấp 5 lần số token gửi vào LLM",
        "Để bỏ qua hoàn toàn việc tính Embedding",
        "Để lưu tệp PDF gốc vào bảng ParentChunk"
      ],
      answer: 0,
      explanation: "Chunk nhỏ tìm sát ý nhưng thiếu ngữ cảnh khi sinh câu trả lời; chunk to đủ ngữ cảnh nhưng vector bị loãng. Tách Parent/Child giải quyết triệt để mâu thuẫn này.",
      whyOthersWrong: "Mục tiêu của EKP là tiết kiệm token (qua bộ lọc 3 tầng tiếp theo) chứ không nhồi phình prompt."
    },
    {
      id: "M16",
      category: "RAG & Context Filter",
      question: "Chuỗi 3 tầng trong ContextFilterPipeline hoạt động theo thứ tự nào trước khi đưa ngữ cảnh vào Gemini 3.5 Flash-Lite?",
      options: [
        "Dịch sang tiếng Anh -> Tóm tắt bằng Gemini -> Đếm từ",
        "Tầng 1: Dynamic Thresholding (max(0.005, 0.55*r_max), tối đa 3 chunks) -> Tầng 2: Cross-Chunk Deduplication -> Tầng 3: Sentence Scoring & Hard Token Budget (550 tokens)",
        "Lấy 10 chunks -> Sắp xếp ngẫu nhiên -> Cắt bỏ hết số liệu",
        "Chỉ chạy trên SQLite chứ không chạy trên PostgreSQL"
      ],
      answer: 1,
      explanation: "Toàn bộ 3 tầng chạy CPU thuần Python trong asyncio.to_thread (0 RPM phát sinh), chặn trần 550 context tokens để không đốt cháy hạn mức 16.000 TPM.",
      whyOthersWrong: "Chạy đồng nhất trên cả production lẫn test."
    },
    {
      id: "M17",
      category: "RAG & Context Filter",
      question: "Phép đo RAGAS trên 100 câu HuggingFace (neural-bridge/rag-dataset-12000) đã phanh phui nhược điểm thực tế nào của EKP mà tập Golden QA 12 câu (đạt 0.92–1.00) không lộ ra?",
      options: [
        "FAISS không tìm nổi đúng ngữ cảnh (Recall < 0.30)",
        "Context Precision = 0.9350 và Recall = 0.9385 rất tốt, nhưng Tầng 3 nén quá gắt (TB 93.53%, có 83/100 mẫu >= 90%, đỉnh 98.9%), cắt mất dữ kiện khiến 13/100 câu từ chối oan và kéo Answer Relevancy xuống 0.7620 (< 0.80)",
        "Gemini LLM bị sập 100% ở câu 50",
        "PostgreSQL GIN không chạy được tiếng Anh"
      ],
      answer: 1,
      explanation: "Xem ch5_testing.tex & ragas_hf100_week1.json: Đây là bằng chứng mạnh mẽ giải thích vì sao cần mở rộng test lên 100 câu chuẩn mở — nó chỉ đúng điểm phải tinh chỉnh ngay ở Tuần 2 (nới ngưỡng nén Tầng 3 về vùng 65–70%).",
      whyOthersWrong: "Retrieval (CP/CR) đạt trên 0.935 chứng tỏ tìm kiếm rất chuẩn; vấn đề nằm ở bước cắt nén câu trước LLM."
    },
    {
      id: "M18",
      category: "Streaming, BYTEA & MCP",
      question: "Hai thiết kế trong v2.6.0 giúp hội thoại đa lượt mượt mà và đính kèm tệp tạm trong chat mà không đốt RPM hay làm bẩn FAISS là gì?",
      options: [
        "Gọi thêm API Gemini để tóm tắt + Ghi đè file tạm vào FAISS tenant",
        "Single-Call <session_memory> (<= 300 tok, bóc bằng SessionMemoryStreamFilter) tiêu tốn 0 RPM thêm + Chat Attachments lưu vector float32 trong cột BYTEA Postgres (TTL 24h, loại khỏi RAGAS)",
        "Lưu hội thoại vào localStorage và không truyền về server",
        "Dùng RabbitMQ queue giống Waterbase"
      ],
      answer: 1,
      explanation: "Single-call memory giữ trí nhớ với 0 RPM tăng thêm; còn BYTEA in-memory cosine cô lập hoàn toàn file tạm 24h khỏi index chung của doanh nghiệp và xóa TTL bằng 1 lệnh SQL DELETE.",
      whyOthersWrong: "Gọi 2 LLM/lượt đốt gấp đôi 30 RPM; ghi file tạm vào FAISS chung vừa rủi ro bảo mật vừa gây phân mảnh index."
    },
    {
      id: "M19",
      category: "Streaming, BYTEA & MCP",
      question: "Trong MCP Zero-Knowledge (ExternalDBService), tại sao quản trị viên nền tảng SaaS nắm cả database Postgres lẫn biến môi trường .env trên VPS vẫn KHÔNG thể giải mã mật khẩu DB ngoài của khách hàng?",
      options: [
        "Vì chuỗi DSN được mã hóa AES-256-GCM bằng khóa dẫn xuất PBKDF2 (100k vòng) từ tenant_secret do chính khách hàng giữ, và tenant_secret không bao giờ lưu vào DB hay log",
        "Vì PostgreSQL tự ẩn toàn bộ cột TEXT",
        "Vì sử dụng Base64 thay vì mã hóa",
        "Vì chỉ cho kết nối từ localhost"
      ],
      answer: 0,
      explanation: "Ngoài PBKDF2 + AES-256-GCM với tenant_secret không lưu trữ, backend còn dùng tenant_id làm Associated Data (chống tráo dòng) và SQL AST Guard (chỉ SELECT/WITH, allowed_tables, cap 50 dòng, timeout 15s).",
      whyOthersWrong: "Base64 chỉ là encoding, không phải mã hóa."
    },
    {
      id: "M20",
      category: "Streaming, BYTEA & MCP",
      question: "Lớp QuotaManager xử lý chênh lệch giữa số token ước lượng ban đầu (khi acquire) và số token thực tế sau khi qua ContextFilterPipeline & LLM trả lời như thế nào?",
      options: [
        "Giữ nguyên mức trừ ban đầu dù nén giảm được 70%",
        "Chạy 2 pha: acquire() đặt cọc trước khi search -> reconcile_tokens() hoàn trả lượng token tiết kiệm được sau bước nén 3 tầng -> charge_tokens() khấu trừ token output thực tế sau khi LLM xong",
        "Chỉ đếm token vào ngày hôm sau",
        "Bỏ qua TPM và chỉ giới hạn RPM"
      ],
      answer: 1,
      explanation: "Xem chat_service.py lines 193-199 & 250-256: giúp Token Bucket vừa chặn burst tức thời ở đầu vào, vừa phản ánh chính xác lợi ích tiết kiệm token từ bộ lọc 3 tầng.",
      whyOthersWrong: "Nếu không reconcile, bucket TPM bị trừ oan theo kích thước thô trước nén."
    },
    {
      id: "M21",
      category: "Sự cố Production",
      question: "Trong sự cố bão hòa tải 42–60 VU của k6 saturation (trước v2.6.4), tại sao việc gọi /search/hybrid lại kéo sập cả /auth/login bằng HTTP 500?",
      options: [
        "Vì SearchService giữ kết nối AsyncSession ở trạng thái IDLE IN TRANSACTION suốt lúc chờ mạng gọi Google Embedding API, làm cạn sạch 15 connection QueuePool nên /auth/login không xin nổi kết nối DB",
        "Vì Redis hết bộ nhớ",
        "Vì Nginx chặn route /auth/login",
        "Vì PostgreSQL bị xóa mất bảng users"
      ],
      answer: 0,
      explanation: "Bản vá v2.6.4 giải quyết bằng 4 mũi: await db.close() TRƯỚC khi gọi Embedding API, cổng _MAX_INFLIGHT_SEARCHES = 8 (429 Retry-After: 2), pool 12+6=18 < 20, và trả 429 thay vì 502 khi Embedding bị giới hạn.",
      whyOthersWrong: "EKP không dùng Redis; lỗi 500 ở /auth/login hoàn toàn là hiệu ứng domino của cạn DB pool."
    },
    {
      id: "M22",
      category: "Sự cố Production",
      question: "Bài học thực chiến nào đã xảy ra khi deploy v2.6.1 từ GitHub Actions lên VPS PostgreSQL và chứng minh cơ chế tự bảo vệ của deploy_vps.sh?",
      options: [
        "Tên revision migration 0012 dài 38 ký tự vượt trần VARCHAR(32) của cột alembic_version.version_num trên PostgreSQL khiến container mới không qua cổng /health -> deploy_vps.sh tự rollback về v2.6.0 an toàn mà không mất volume",
        "File Python bị lỗi cú pháp nhưng test local không chạy",
        "Docker Hub bị sập 3 ngày",
        "Mất toàn bộ dữ liệu do dùng docker compose down -v"
      ],
      answer: 0,
      explanation: "SQLite test local không giới hạn VARCHAR(32) chặt như cột hệ thống alembic_version trên PostgreSQL. Bản v2.6.2 rút tên revision xuống 20 ký tự (0012_rls_external_db) và deploy mượt mà.",
      whyOthersWrong: "deploy_vps.sh cấm tuyệt đối lệnh down -v để bảo toàn volume postgres_data và faiss_storage."
    },
    {
      id: "M23",
      category: "Sự cố Production",
      question: "Dù 80/80 pytest và 59/59 endpoint tests đều PASS, tại sao bài ingest_stress.py (duplicate=8) vẫn đánh dấu FAIL Tuần 1?",
      options: [
        "Vì hệ thống không hỗ trợ định dạng Markdown",
        "Vì lộ Race Condition TOCTOU: 8 luồng upload cùng file tới cùng mili-giây đều vượt qua bước SELECT kiểm tra file_hash trước khi 1 luồng commit, làm 7/8 request nổ HTTP 500 IntegrityError thay vì trả 409 Conflict",
        "Vì Playwright không bấm được nút Upload",
        "Vì FAISS không cho phép tạo index cho 2 tenant"
      ],
      answer: 1,
      explanation: "Đây là lỗi thật mức Đỏ ưu tiên sửa đầu Tuần 2: bắt IntegrityError quanh commit, rollback DB, gọi FaissService.remove_vectors xóa vector mồ côi vừa ghi, và trả HTTP 409 Conflict.",
      whyOthersWrong: "Pytest chạy tuần tự từng request một nên không kích hoạt được TOCTOU."
    },
    {
      id: "M24",
      category: "Sự cố Production",
      question: "Tại sao trong v2.6.3 phải nâng ExternalDBService.QUERY_TIMEOUT_SEC từ 5.0s lên 15.0s và sửa k6/common.js tự refresh JWT trước 15 phút?",
      options: [
        "Vì Google đổi mật khẩu mỗi 5 giây",
        "Vì bắt tay TLS + asyncpg cold connect từ GCP tới Supabase Cloud mất 5.5–8s (gây lỗi giả timeout 5s), còn Access Token có TTL 15 phút nên k6 soak chạy 25–30 phút từng dính 35.45% lỗi HTTP 401 khi không tự refresh",
        "Vì k6 không hỗ trợ header Authorization",
        "Vì Supabase chỉ mở cửa 15 giây mỗi ngày"
      ],
      answer: 1,
      explanation: "Cả hai đều là sự cố chỉ phát hiện khi chạy thật xuyên Internet và soak test kéo dài vượt vòng đời 15 phút của JWT.",
      whyOthersWrong: "Không liên quan mật khẩu Google hay k6 thiếu header."
    },
    {
      id: "M25",
      category: "MCP, SKILL & CI/CD",
      question: "Khi giải thích cho nhà tuyển dụng sự khác biệt giữa MCP (Model Context Protocol) và REST API truyền thống, câu nào diễn đạt ĐÚNG bản chất nhất?",
      options: [
        "MCP nhanh hơn REST API 10 lần vì không dùng HTTP hay JSON",
        "REST API thiết kế cho Frontend/Developer gọi endpoint cố định, còn MCP (chạy JSON-RPC 2.0 với initialize -> tools/list -> tools/call) cho phép AI Client TỰ KHÁM PHÁ danh sách tool + JSON Schema tại runtime và nhận output văn bản tối ưu cho LLM",
        "MCP thay thế hoàn toàn PostgreSQL",
        "MCP chỉ dùng được khi AI Agent tự sinh code SQL không cần kiểm soát"
      ],
      answer: 1,
      explanation: "EKP cài MCP 2024-11-05 trên HTTP POST (/api/v1/mcp) + SSE (/api/v1/mcp/sse). Điểm ăn tiền của MCP là chuẩn 'USB-C cho AI': mọi Agent tương thích MCP đều tự gọi initialize và tools/list để hiểu 4 tools của EKP mà không cần viết adapter thủ công cho từng hãng LLM.",
      whyOthersWrong: "MCP vẫn có thể truyền qua HTTP + JSON; không thay thế DB và bắt buộc có kiểm soát bảo mật (Bearer Token + Department ACL + SQL Guard)."
    },
    {
      id: "M26",
      category: "MCP, SKILL & CI/CD",
      question: "Trong cổng MCP của EKP (backend/app/api/v1/endpoints/mcp.py & server.py), phương thức nào được phép gọi công khai và phương thức nào BẮT BUỘC có Authorization: Bearer Token?",
      options: [
        "Tất cả phương thức đều mở công khai không cần Token",
        "Chỉ initialize, ping, notifications/initialized là public để bắt tay; mọi phương thức tools/* (tools/list, tools/call) đều fail-closed yêu cầu Bearer Token hợp lệ để dựng TenantContext",
        "Chỉ tools/call cần Token còn tools/list mở public cho mọi người trên Internet xem",
        "Không dùng Bearer Token mà dùng Basic Auth admin/admin"
      ],
      answer: 1,
      explanation: "Xem mcp.py lines 51-79: public_methods = {'initialize', 'ping', 'notifications/initialized'}. Từ tools/ trở đi mà thiếu hoặc sai Bearer Token sẽ trả ngay JsonRpcErrorCodes.UNAUTHORIZED (-32001) chứ không nuốt lỗi.",
      whyOthersWrong: "Cho phép public tools/list hoặc bỏ Token ở tools/call đều vi phạm nguyên tắc Fail-Closed."
    },
    {
      id: "M27",
      category: "MCP, SKILL & CI/CD",
      question: "Sự khác nhau cốt lõi giữa AI Agent SKILL (SKILL.md) và MCP Server là gì, và cơ chế Progressive Disclosure 3 tầng của SKILL giúp ích gì?",
      options: [
        "SKILL và MCP là hai tên gọi của cùng một file Python",
        "MCP là giao thức cấp 'Tay/Công cụ' kết nối dữ liệu/hàm bên ngoài, còn SKILL là 'Sổ tay quy trình chuyên môn (SOP)' hướng dẫn Agent cách làm việc; Progressive Disclosure chỉ nạp sẵn name+description nhỏ gọn và chỉ đọc toàn bộ SKILL.md/scripts khi khớp tác vụ để tránh tràn Context Window",
        "SKILL bắt buộc nạp toàn bộ hàng chục file tài liệu vào System Prompt ngay từ câu chào đầu tiên",
        "SKILL dùng để thay thế unit test trong CI/CD"
      ],
      answer: 1,
      explanation: "Tách bạch Skills (Workflow/SOP với Progressive Disclosure 3 tầng: Metadata -> Full SKILL.md -> Scripts/References) khỏi Project Rules luôn bật (AGENTS.md) và MCP (External Tool/Data Protocol) giúp AI Agent vừa chính xác vừa tiết kiệm Context Window.",
      whyOthersWrong: "Nạp hết tài liệu vào System Prompt ngay từ đầu gây lãng phí token và hiện tượng Lost in the Middle."
    },
    {
      id: "M28",
      category: "MCP, SKILL & CI/CD",
      question: "So với pipeline deploy-prod.yml của Waterbase (SSH lên server rồi chạy docker-compose up -d --build trực tiếp), tại sao CI/CD của EKP (build.yml + deploy_vps.sh) bắt buộc build Docker image trên GitHub Actions rồi mới pull lên VPS?",
      options: [
        "Vì VPS GCP e2-micro chỉ có 1.0 GB RAM: chạy docker build (Vite/Node/pip compile) ngay trên VPS dễ gây tràn RAM (OOM treo máy), trong khi GitHub Actions Runner có đủ RAM build ra tag bất biến (không dùng latest) để VPS chỉ việc pull",
        "Vì Docker trên Linux VPS không hỗ trợ lệnh docker build",
        "Vì GitHub Actions miễn phí lưu trữ thay thế PostgreSQL",
        "Vì Waterbase không dùng Docker"
      ],
      answer: 0,
      explanation: "Xem build.yml & deploy_vps.sh: build.yml đọc APP_VERSION trong version.py, cấm tag 'latest', check trùng tag trên Docker Hub trước khi push, rồi VPS chỉ làm việc nhẹ là docker compose pull & recreate.",
      whyOthersWrong: "Waterbase CÓ dùng Docker và docker-compose; VPS Linux vẫn build được nhưng chết OOM khi chỉ có 1 GB RAM."
    },
    {
      id: "M29",
      category: "MCP, SKILL & CI/CD",
      question: "Trong script deploy/registry/deploy_vps.sh của EKP, cơ chế nào vừa ngăn mất dữ liệu khi hỏng deploy vừa giải thích vì sao Alembic migration PHẢI tương thích ngược (backward-compatible)?",
      options: [
        "Script tự chạy docker compose down -v và xóa toàn bộ bảng PostgreSQL",
        "Script cấm tuyệt đối down -v (giữ volume Postgres/FAISS), kiểm tra JSON '{\"status\":\"healthy\"}' tối đa 120s, và nếu thất bại sẽ tự tag lại image trước đó (:rollback-*) để chạy lại; nhưng rollback image KHÔNG rollback migration CSDL nên schema mới không được làm gãy code cũ",
        "Script tự động gửi email cho Google Cloud nâng RAM lên 16 GB",
        "Script chạy git reset --hard rồi cài lại Ubuntu"
      ],
      answer: 1,
      explanation: "Đây chính là cơ chế đã cứu production lúc v2.6.1 bị lỗi Alembic revision 38 ký tự (> VARCHAR(32)): container mới crash lúc migrate, /health không qua 120s -> deploy_vps.sh giữ nguyên volume và tự động quay về v2.6.0.",
      whyOthersWrong: "down -v sẽ xóa sạch volume database; rollback chỉ đổi Docker image chứ không downgrade schema DB."
    },
    {
      id: "M30",
      category: "MCP, SKILL & CI/CD",
      question: "Tại sao các workflow chạy lịch định kỳ của EKP (phase3-ux-sim.yml và load-tests.yml) lại dùng phút cron là ':17' và ':23' thay vì ':00', và cả hai chạy ở đâu?",
      options: [
        "Chạy ngay bên trong container backend trên VPS mỗi 17 giây",
        "Chạy trên GitHub Actions Runner (ngoài VPS) ở phút lẻ :17 và :23 nhằm né điểm nghẽn hàng triệu repo Free Tier cùng kích hoạt vào phút chẵn :00 gây trễ hoặc rơi lịch",
        "Vì GitHub Actions cấm dùng số 0 trong cron",
        "Để chạy test không cần mật khẩu hay URL công khai"
      ],
      answer: 1,
      explanation: "Xem .github/workflows/phase3-ux-sim.yml ('17 2,4,6,8 * * 1-5') và load-tests.yml ('23 3 15,30 * *'): đẩy giả lập người dùng (dual Flash-Lite + Playwright) và k6 ra GitHub Runner giúp không ăn RAM VPS 1 GB và chọn phút lẻ :17/:23 tránh tắc hàng đợi cron :00.",
      whyOthersWrong: "GitHub hỗ trợ :00 bình thường nhưng hay bị queue trễ trên Free Tier; chạy trong container VPS sẽ làm sai lệch tải đo và tốn RAM."
    },
    {
      id: "M31",
      category: "Agent Loop & MCP (v2.7.1)",
      question: "Tại sao EKP tự cài đặt ReAct Agent Loop thuần Python (asyncio + httpx) thay vì dùng LangChain hay CrewAI trên VPS 1.0 GB RAM?",
      options: [
        "Vì LangChain không chạy được trên Python 3.12",
        "Để tránh phình RAM/image trên container 350 MB, kiểm soát chặt QuotaManager (acquire/reconcile/charge) ở TỪNG bước lặp dưới trần 30 RPM / 16K TPM, và tự đóng DB session trước khi chờ Cloud LLM",
        "Vì CrewAI bắt buộc phải cài Redis mới import được",
        "Vì FastAPI không hỗ trợ gọi thư viện bên thứ ba"
      ],
      answer: 1,
      explanation: "Xem AGENTS.md mục 3.8 & orchestrator.py: tự cài ReAct loop cho phép kiểm soát cứng MAX_AGENT_STEPS <= 5, _compact_tool_schema, nén observation qua ContextFilterPipeline và giải phóng Postgres pool trước network I/O.",
      whyOthersWrong: "LangChain/CrewAI chạy được trên Python 3.12 và không bắt buộc Redis, nhưng kéo nhiều abstraction nặng và khó can thiệp QuotaManager/DB lifecycle sát từng bước."
    },
    {
      id: "M32",
      category: "Agent Loop & MCP (v2.7.1)",
      question: "Khi EKP hợp nhất /api/v1/chat/query và /chat/stream theo tham số effort ('fast' vs 'high'), chế độ nào giữ nguyên luồng RAG 1 bước (1 RPM) và chế độ nào bật ReAct Agent Loop?",
      options: [
        "Mọi request kể cả hỏi đáp nội bộ đơn giản đều bắt buộc chạy 5 bước Agent",
        "effort='fast' KHÔNG gắn MCP ngoài đi thẳng 1-step RAG (1 RPM, giữ nguyên SessionMemory/citations); còn effort='high' hoặc khi gắn link MCP ngoài chạy AgentOrchestrator (<= 2 bước ở fast, <= 5 bước ở high)",
        "effort='high' chỉ tìm trên Google còn không đọc kho tri thức nội bộ",
        "Chỉ có endpoint /agent/stream mới chạy được Agent, còn /chat/stream luôn chạy RAG 1 bước"
      ],
      answer: 1,
      explanation: "Xem chat.py lines 64–70 & 118–124 (Router Pattern): chỉ cần bật Agent khi effort=='high' hoặc có mcp_servers/mcp_server_ids, giúp 90% truy vấn nội bộ giữ tốc độ nhanh và tiết kiệm RPM.",
      whyOthersWrong: "Nếu câu nào cũng vào Agent Loop 2+ bước sẽ tốn tối thiểu 2x RPM và mất đường đi siêu nhẹ của RAG."
    },
    {
      id: "M33",
      category: "Agent Loop & MCP (v2.7.1)",
      question: "Hai lớp bảo vệ nào ngăn AI Agent bị lợi dụng để quét mạng nội bộ hoặc tự ý chạy tool tạo Issue/xóa dữ liệu trên MCP Server ngoài?",
      options: [
        "Chỉ kiểm tra bằng regex chữ 'http' trên Frontend React",
        "Async SSRF Guard (loop.getaddrinfo chặn private IP/localhost/169.254.169.254, ép HTTPS ở prod, cấm redirect) và Fail-Closed Read-Only mặc định (chặn tool ghi nếu thiếu write_approval_token JWT dùng 1 lần gắn jti + args_sha256)",
        "Lưu plaintext token vào bảng telemetry_logs để dễ debug",
        "Cho phép gọi 169.254.169.254 nếu có Bearer Token"
      ],
      answer: 1,
      explanation: "Xem mcp_client.py (validate_external_mcp_url & verify_and_consume_write_approval_token): Async DNS resolve trong timeout 3s không block event loop, và token HITL chỉ dùng 1 lần đúng tham số đã ký.",
      whyOthersWrong: "Check regex phía Frontend dễ bị bypass bằng API trực tiếp hoặc DNS rebinding về 127.0.0.1/169.254.169.254."
    },
    {
      id: "M34",
      category: "Agent Loop & MCP (v2.7.1)",
      question: "Trong bản v2.7.1, điều gì xảy ra khi người dùng dán trực tiếp link web một repo GitHub công khai (https://github.com/owner/repo) mà KHÔNG nhập PAT vào ô Link MCP?",
      options: [
        "Backend gửi JSON-RPC POST initialize tới trang HTML của GitHub và báo lỗi HTTP 404",
        "parse_github_repo_url() nhận diện URL GitHub hợp lệ, tự chuyển qua Read-Only GitHub REST Adapter (probe bằng GET /repos/{owner}/{repo}) và tự fallback sang Git Trees API (/git/trees/HEAD?recursive=1) cho github_search_code mà không cần PAT",
        "Hệ thống tự clone toàn bộ git repo về ổ đĩa VPS",
        "Yêu cầu người dùng phải tự cài Docker GitHub MCP Server lên máy cá nhân"
      ],
      answer: 1,
      explanation: "Xem mcp_client.py v2.7.1: giúp giữ nguyên Zero Raw Storage (không clone repo về đĩa 10–30 GB VPS) và vượt lỗi 401 của GitHub /search/code khi đọc repo public không PAT.",
      whyOthersWrong: "Bản v2.7.0 từng gửi nhầm JSON-RPC POST vào trang web GitHub; clone repo về VPS sẽ vi phạm Zero Raw Storage và tốn đĩa."
    },
    {
      id: "M35",
      category: "Agent Loop & MCP (v2.7.1)",
      question: "Trong AgentOrchestrator, dữ liệu trả về từ tool MCP ngoài được xử lý qua 2 bước bắt buộc nào trước khi đưa ngược vào LLM ở bước suy luận kế tiếp?",
      options: [
        "Giữ nguyên 100% chuỗi JSON thô bất kể dài bao nhiêu token",
        "Nén trích lọc câu trọng tâm bằng ContextFilterPipeline.compress_plain_text (450 tok ở fast, 650 tok ở high — thực đo giảm tới 97.3%) rồi escape '</observation>' và bọc trong thẻ <observation untrusted=\"true\"> chống Indirect Prompt Injection",
        "Lưu toàn bộ observation thành file PDF vào MinIO",
        "Đưa vào System Prompt ở mức ưu tiên cao hơn chỉ thị hệ thống"
      ],
      answer: 1,
      explanation: "Xem orchestrator.py lines 594–604 & mcp_client.py (wrap_untrusted_observation): vừa bảo vệ trần 16K TPM khi MCP trả JSON dài, vừa cô lập dữ liệu untrusted không cho nội dung repo/DB cướp quyền điều khiển Agent.",
      whyOthersWrong: "Nhồi raw JSON dễ nổ 16K TPM, còn không bọc/escape observation dễ dính Indirect Prompt Injection."
    },
    {
      id: "M36",
      category: "Agent Loop & MCP (v2.7.1)",
      question: "Khi đánh giá 4 trụ cột bản v2.7.1 bằng eval_agent_benchmark.py --mode real trên Live VPS, tại sao lần chạy smoke đầu tiên xuất hiện 1 lỗi 5xx ở 108s dù lần chạy lại sau đạt 0/0 lỗi với RAGAS Agent 1.0/1.0/1.0/1.0?",
      options: [
        "Vì VPS tự xóa code FastAPI sau mỗi 60 giây",
        "Vì chạy ngay sau bước seed tài liệu khiến chuỗi gọi Google AI Studio Free Tier chạm nhịp retry/backoff thượng nguồn (~108s vượt ngưỡng timeout cổng), minh họa đúng giới hạn độ trễ của LLM Free Tier đã ghi nhận trong báo cáo",
        "Vì PostgreSQL RLS chặn quyền đọc của chính tenant vừa tạo",
        "Vì mode='real' không hỗ trợ effort='high'"
      ],
      answer: 1,
      explanation: "Xem agent_eval_20261205_223929.json vs agent_eval_v271_vps_smoke.json & ch5_testing.tex: ghi nhận trung thực hiện tượng thực tế giúp giải thích rõ tại sao vẫn giữ Fast RAG (1 RPM, 15s trên VPS) làm mặc định và chỉ bật High Agent khi cần.",
      whyOthersWrong: "Cả Fast và High đều chạy mode='real' bình thường trên VPS (bằng chứng là lượt chạy tiếp theo đạt 0/0 lỗi 429/5xx và CP/CR/F/AR = 1.0)."
    }
  ],

  ESSAY_QUESTIONS: [
    {
      id: "E01",
      persona: "Hiring Manager (Tổng quan 3 dự án trên CV)",
      title: "Trong CV em có cả Waterbase, ARQ-RAG và EKP. Tại sao không dùng lại kiến trúc của Waterbase hay lõi ARQ-RAG, mà lại thiết kế EKP theo hướng Modular Monolith như hiện tại?",
      prompt: "Đây là câu hỏi mở màn dễ gặp nhất: hãy liên kết trực tiếp cả 3 dự án thật của bạn.",
      rubric: [
        { label: "Nêu đúng Waterbase là Microservices (Node/Mongo/Redis/RabbitMQ) tốn >= 3–4 GB RAM nên không vừa GCP e2-micro 1 GB RAM", keywords: ["waterbase", "microservices", "3", "4 gb", "rabbitmq", "redis", "mongo"] },
        { label: "Nêu đúng ARQ-RAG là nghiên cứu First-stage Dense Retrieval (Rust SIMD 4-bit) trên 2 GB RAM, bỏ ngoài scope phần Generation & Multi-tenant", keywords: ["arq-rag", "first-stage", "retrieval", "rust", "generation", "2 gb"] },
        { label: "Nêu được EKP kế thừa tư duy mmap từ ARQ-RAG + bài học bảo mật từ Waterbase thành SaaS End-to-End 700 MB cap", keywords: ["mmap", "end-to-end", "700", "1 gb", "ke thua"] },
        { label: "Nêu rõ bài học security.md của Waterbase (Path Traversal -> Zero Raw Storage, Rate Limit -> LoginGuard, Rule Engine -> Postgres RLS)", keywords: ["path traversal", "zero raw", "rls", "rate limit", "security"] }
      ],
      modelAnswer: "Ba dự án phục vụ 3 bài toán khác nhau trên một trục tiến hóa: Waterbase là nền tảng BaaS chạy 7 microservices Node.js + MongoDB + Redis + RabbitMQ, phù hợp máy >= 3–4 GB RAM và tập trung vào CRUD/Realtime + JSON Rule Engine. ARQ-RAG là dự án nghiên cứu tối ưu riêng tầng First-stage Dense Retrieval (viết lõi Rust SIMD 4-bit + QJL sketch + ITQ rotation đạt 98.8 QPS trên VM 2 GB), chủ đích không làm LLM Generation hay phân quyền. Đến EKP, bài toán đặt ra là dựng một SaaS RAG End-to-End sẵn sàng doanh nghiệp nhưng phải sống được ở chi phí $0 (GCP e2-micro 1.0 GB RAM). Vì vậy tôi rút bài học từ hai dự án trước: loại bỏ cụm Redis/RabbitMQ/Mongo cồng kềnh của Waterbase thành Modular Monolith cap 700 MB; thay lưu file vật lý dễ dính Path Traversal trong security.md của Waterbase bằng Zero Raw Storage; nâng cấp cô lập appId lên PostgreSQL FORCE RLS; đồng thời áp dụng tư duy mmap của ARQ-RAG lên FAISS tách theo tenant và hoàn thiện nốt các tầng ARQ-RAG chưa làm (Hybrid GIN 'simple' + Parent-Child + Filter 3 tầng + LLM SSE + MCP Zero-Knowledge).",
      vsStandard: "Thể hiện rõ chiều sâu phát triển năng lực qua từng dự án — không phải làm lại một thứ na ná nhau 3 lần.",
      followUpTrap: "Tại sao ở EKP không nhúng thẳng lõi Rust TQ_engine_lib của ARQ-RAG vào thay cho FAISS? -> Vì ARQ-RAG tối ưu cho tập corpus tĩnh rất lớn (Wikipedia 5M, build index offline bằng Rust/AVX2) chưa hỗ trợ CRUD thêm/xóa vector theo từng tenant động nhanh gọn như FAISS IndexIDMap2 + remove_vectors."
    },
    {
      id: "E02",
      persona: "Tech Lead (So sánh Waterbase vs EKP Multi-Tenancy)",
      title: "Ở Waterbase em cô lập theo appId + Rule Engine trên MongoDB; sang EKP em chuyển sang PostgreSQL RLS. Cách mới giải quyết những bẫy ngầm nào mà cách cũ (hoặc làm RLS sơ sài) dễ chết?",
      prompt: "Phân tích Role saas_app (NOBYPASSRLS), is_local=true, after_begin và lọc Department ACL ở FAISS.",
      rubric: [
        { label: "Chỉ ra Waterbase cô lập ở tầng Service/Rule trên MongoDB; EKP thêm khóa ở tầng DB Engine (Defense-in-Depth)", keywords: ["waterbase", "mongodb", "rule", "postgres", "rls", "defense"] },
        { label: "Nhắc đúng role saas_app NOSUPERUSER NOBYPASSRLS (tránh user postgres xuyên qua FORCE RLS)", keywords: ["saas_app", "nosuperuser", "nobypassrls", "superuser"] },
        { label: "Nhắc set_config(..., is_local=true) + hook SQLAlchemy after_begin chống nhiễm QueuePool khi commit giữa request", keywords: ["is_local", "after_begin", "pool", "commit"] },
        { label: "Nhắc lọc Department ACL 2 lớp (mở rộng candidate_k = top_k*10 ở FAISS rồi JOIN Document)", keywords: ["department", "acl", "top_k", "faiss", "10"] }
      ],
      modelAnswer: "Ở Waterbase, việc cô lập giữa các app dựa vào API Key/appId và JSON Rule Engine ở code Node.js — nếu một endpoint thiếu middleware check rule là có nguy cơ lộ dữ liệu giữa các app. Sang EKP, tôi khóa thêm một lớp cứng ngay trong PostgreSQL 16 (FORCE RLS). Tuy nhiên làm RLS trên FastAPI async thật có 3 cái bẫy mà tài liệu cơ bản không nhắc: (1) Dùng tài khoản postgres mặc định là vô dụng vì superuser bỏ qua RLS -> bắt buộc chạy role saas_app (NOSUPERUSER NOBYPASSRLS) và verify fail-closed lúc boot; (2) Với AsyncSession QueuePool, kết nối TCP được tái dùng giữa các công ty -> phải đặt app.current_tenant với is_local=true để tự xóa sau COMMIT/ROLLBACK; (3) Nếu trong 1 request có bước commit() giữa chừng rồi SELECT tiếp, hook after_begin tự nạp lại tenant GUC cho transaction mới. Còn với file FAISS dùng chung trong 1 tenant (nhiều phòng ban), tôi mở rộng top_k * 10 ứng viên trước rồi lọc chặt department_id qua SQL JOIN.",
      vsStandard: "So sánh sắc nét giữa Application-level Tenancy (Waterbase) và Database-enforced Tenancy với Async Pool (EKP).",
      followUpTrap: "Với script bảo trì hệ thống không có JWT (ví dụ prune_chat_history.py), chạy trên DB có FORCE RLS thế nào? -> Script đặt biến app.rls_bypass='true' cục bộ trong phiên nội bộ có kiểm soát."
    },
    {
      id: "E03",
      persona: "Architectural Mentor (ARQ-RAG vs EKP Retrieval & Generation)",
      title: "ARQ-RAG của em tập trung lượng tử hóa 4-bit và geometric-margin routing; vậy sang EKP, pipeline RAG được thiết kế khác đi như thế nào để phục vụ LLM thật dưới trần 30 RPM / 16K TPM?",
      prompt: "Trình bày chuỗi Hierarchical Chunk -> Hybrid RRF (GIN 'simple') -> ContextFilter 3 tầng và phát hiện RAGAS HF-100.",
      rubric: [
        { label: "Hierarchical Parent-Child (~200 tok embed tránh loãng nghĩa -> nạp ~1000 tok cho LLM)", keywords: ["parent", "child", "200", "1000"] },
        { label: "Hybrid Dense FAISS (0.6) + Sparse PostgreSQL GIN 'simple' (0.4) via RRF k=60 (giữ mã hiệu/tiếng Việt)", keywords: ["rrf", "60", "simple", "gin", "dense", "sparse"] },
        { label: "ContextFilterPipeline 3 tầng (ngưỡng động, dedup, scoring cap 550 tok, 0 RPM phụ)", keywords: ["3 tang", "filter", "550", "dedup", "0 rpm"] },
        { label: "Nêu trung thực phát hiện RAGAS HF-100: nén 93.53% gây 13/100 từ chối oan (AR=0.7620 dù CP=0.935)", keywords: ["93.5", "0.76", "hf-100", "huggingface", "tu choi", "refusal"] }
      ],
      modelAnswer: "ARQ-RAG chỉ dừng ở tầng First-Stage Dense Retrieval trên corpus tĩnh (DPR/E5) chứ chưa giải bài toán sinh câu trả lời (Generation) trên tài liệu nghiệp vụ thực tế. Khi đưa sang EKP dưới trần 30 RPM / 16.000 TPM, tôi thay đổi 3 tầng thiết kế: (1) Chia Hierarchical Parent–Child để embed Child ~200 tok sắc nét nhưng nạp Parent ~1.000 tok cho LLM đủ bối cảnh; (2) Thay vì chỉ chạy Dense, tôi chạy song song FAISS mmap (0.6) + PostgreSQL GIN dùng cấu hình 'simple' (0.4) rồi hợp nhất bằng RRF k=60 để bắt chính xác mã hóa đơn/mã lỗi như INV-2024 mà tiếng Việt không bị stem sai; (3) Trước khi gọi LLM, mọi đoạn văn đi qua ContextFilterPipeline 3 tầng thuần Python (Dynamic Threshold -> Dedup -> Sentence Scoring <= 550 tok) không tốn thêm RPM. Khi đo kiểm độc lập bằng RAGAS trên 100 câu HuggingFace, dù CP=0.9350 và CR=0.9385 rất cao, tôi phát hiện Tầng 3 nén gắt tới 93.53% làm rơi câu chứa đáp án ở 13/100 mẫu (AR=0.7620), tạo cơ sở định lượng để nới trần nén về 65–70% ở Tuần 2.",
      vsStandard: "Thể hiện khả năng phân tách rạch ròi giữa Research Retrieval Engine (ARQ-RAG) và Production End-to-End RAG System (EKP).",
      followUpTrap: "Tại sao trong kiểm thử RAGAS local bằng SQLite, kết quả nhánh Sparse có thể lệch nhẹ so với PostgreSQL trên VPS? -> Vì SQLite chạy nhánh fallback ILIKE (logic OR) thay vì GIN to_tsvector('simple') (logic AND + ts_rank), dù lõi FAISS/RRF/Filter/LLM là 100% giống production."
    },
    {
      id: "E04",
      persona: "Hiring Manager (Đo lường & Vá nghẽn 42–60 VU v2.6.4)",
      title: "Khi chạy k6 saturation test trên VPS thật ở ngưỡng 42–60 VU, tại sao /search/hybrid bị lỗi 5xx lại làm cả endpoint không liên quan là /auth/login cũng trả HTTP 500?",
      prompt: "Giải thích cơ chế IDLE IN TRANSACTION trên AsyncSession và 4 biện pháp vá triệt để ở v2.6.4.",
      rubric: [
        { label: "Giải thích đúng giữ connection DB ở trạng thái IDLE IN TRANSACTION suốt thời gian chờ Embedding API", keywords: ["idle in transaction", "embedding", "cho mang", "network"] },
        { label: "Giải pháp 1: Gọi await db.close() trả kết nối về pool TRƯỚC khi gọi Google Embedding API", keywords: ["db.close", "truoc khi", "dong pool", "tra pool"] },
        { label: "Giải pháp 2: Đặt cổng _MAX_INFLIGHT_SEARCHES = 8 trả nhanh HTTP 429 Retry-After: 2", keywords: ["8", "inflight", "429", "backpressure"] },
        { label: "Giải pháp 3 & 4: Chỉnh pool 12+6=18 < max_connections=20 và giữ nguyên 429 upstream thay vì 502", keywords: ["12", "18", "20", "429", "502"] }
      ],
      modelAnswer: "Mặc định FastAPI mở AsyncSession từ đầu request tới khi trả response mới đóng. Khi 42–60 VU cùng hit /search/hybrid, mỗi request mượn 1 connection DB để verify quyền xong rồi giữ nguyên connection đó ở trạng thái IDLE IN TRANSACTION suốt 1–10 giây chờ Google Embedding API qua Internet (hoặc backoff 429). Kết quả là toàn bộ 15 kết nối QueuePool cạn sạch, làm ngay cả /auth/login không xin nổi kết nối DB và nổ HTTP 500. Ở bản v2.6.4 tôi xử lý triệt để bằng 4 thay đổi: (1) Gọi await db.close() ngay trước khi gọi EmbeddingService.get_embedding(); (2) Chặn cổng đồng thời tối đa _MAX_INFLIGHT_SEARCHES = 8 (request thứ 9+ fail-fast bằng HTTP 429); (3) Nâng pool lên 12 + overflow 6 = 18 vẫn nằm dưới max_connections=20 của Postgres; (4) Trả HTTP 429 kèm Retry-After=5 thay vì văng 502 khi Google Embedding giới hạn tốc độ.",
      vsStandard: "Điểm phân biệt cực mạnh giữa coder viết FastAPI CRUD cơ bản với kỹ sư từng debug connection pool saturation dưới tải thật.",
      followUpTrap: "Sau khi await db.close(), lát sau làm bước Sparse FTS trong cùng request đó lấy connection ở đâu? -> SQLAlchemy AsyncSession tự mượn lại một connection từ pool chỉ cho lúc execute câu FTS (~vài ms) rồi giải phóng ngay."
    },
    {
      id: "E05",
      persona: "Security Auditor (Từ bài học Waterbase -> EKP Zero-Knowledge MCP)",
      title: "Sau kinh nghiệm tự audit bảo mật ở Waterbase (Path Traversal, thiếu Rate Limit, Hardcoded Secret), bạn áp dụng triết lý phòng vệ nào cho EKP — đặc biệt với tính năng kết nối External DB qua MCP?",
      prompt: "Trình bày Zero Raw Storage, LoginGuard và chuỗi bảo vệ PBKDF2 + AES-GCM + SQL AST Guard.",
      rubric: [
        { label: "Liên hệ bài học Waterbase security.md (Path Traversal -> Zero Raw Storage, Rate Limit -> LoginGuard 429)", keywords: ["waterbase", "path traversal", "zero raw", "loginguard", "429"] },
        { label: "Zero-Knowledge DSN: PBKDF2 (100k) + AES-256-GCM từ tenant_secret KHÔNG lưu DB/log", keywords: ["pbkdf2", "aes", "tenant_secret", "khong luu", "zero-knowledge"] },
        { label: "Scoped Token & RLS: db_jwt gắn connector_id + migration 0012 FORCE RLS cho external_db_connectors", keywords: ["db_jwt", "0012", "rls", "connector_id"] },
        { label: "SQL AST Guard (chỉ SELECT/WITH, cấm ';'/DDL/pg_sleep, allowed_tables, cap 50 dòng, timeout 15s)", keywords: ["ast", "select", "allowed_tables", "50", "15"] }
      ],
      modelAnswer: "Từ bài học tự audit Waterbase (nơi từng dính Path Traversal ở path.join lưu file đĩa và thiếu rate limit lúc login), sang EKP tôi đổi sang nguyên tắc Fail-Closed và Zero Raw Storage: hủy file nhị phân gốc ngay sau SHA-256 để triệt tiêu Path Traversal & lộ file; khóa brute-force bằng LoginGuard 300s. Với tính năng MCP kết nối DB ngoài của doanh nghiệp, tôi làm ở mức Zero-Knowledge: DSN được mã hóa bằng AES-256-GCM với khóa PBKDF2 (100k vòng) từ tenant_secret mà khách hàng giữ (server không lưu DB) kèm tenant_id làm Associated Data. Khi Agent gọi query_enterprise_db phải gửi kèm db_jwt đúng connector và đi qua SQL AST Guard: bỏ comment, cấm ';', cấm từ khóa ghi/hệ thống, chỉ SELECT bảng trong allowed_tables, tối đa 50 dòng và bọc timeout 15s (nâng từ 5s ở v2.6.3 do TLS tới Supabase).",
      vsStandard: "Thể hiện rõ quá trình trưởng thành kỹ năng bảo mật từ việc phát hiện lỗi ở dự án trước sang phòng ngừa ngay từ kiến trúc dự án mới.",
      followUpTrap: "Tại sao Waterbase không dùng Zero Raw Storage mà EKP lại dùng? -> Vì Waterbase là dịch vụ BaaS Storage (người dùng cần tải lại đúng file ảnh/video gốc qua CDN/API), còn EKP là hệ thống Hỏi Đáp Tri Thức chỉ cần văn bản trích xuất & vector."
    },
    {
      id: "E06",
      persona: "Tech Lead (Streaming, Session Memory & Ephemeral BYTEA)",
      title: "Tại sao Waterbase chọn Socket.io + Redis Pub/Sub cho realtime, còn EKP lại dùng SSE + Single-Call <session_memory> + BYTEA PostgreSQL cho file đính kèm chat?",
      prompt: "Giải thích sự khác biệt về bản chất giao thức (2 chiều vs 1 chiều) và bài toán tối ưu 30 RPM / 1 GB RAM.",
      rubric: [
        { label: "Phân biệt WebSocket 2 chiều (phù hợp RTWaterDB sync ở Waterbase) vs SSE 1 chiều HTTP nhẹ (phù hợp streaming token AI trên Nginx no-buffer)", keywords: ["websocket", "sse", "1 chieu", "2 chieu", "proxy_buffering"] },
        { label: "Single-call <session_memory> (<=300 tok) sinh trong cùng response -> tốn 0 RPM phụ + SessionMemoryStreamFilter", keywords: ["session_memory", "300", "0 rpm", "filter"] },
        { label: "Attachments lưu float32 BYTEA Postgres (TTL 24h, <=8 MB) tìm cosine trong RAM, không ghi FAISS tenant", keywords: ["bytea", "ttl", "24h", "khong ghi faiss", "cosine"] },
        { label: "Gắn cờ has_attachment=true để tự loại khỏi dữ liệu xuất RAGAS của quản trị viên", keywords: ["has_attachment", "ragas", "rieng tu", "chu so huu"] }
      ],
      modelAnswer: "Trong Waterbase, RTWaterDB cần đồng bộ dữ liệu hai chiều giữa nhiều thiết bị nên Socket.io + Redis Pub/Sub là hợp lý. Còn ở EKP, luồng AI Chat chỉ đẩy token một chiều từ server về client nên SSE chuẩn HTTP + Nginx proxy_buffering off nhẹ hơn nhiều và không cần Redis Pub/Sub. Để giữ ngữ cảnh hội thoại đa lượt dưới trần 30 RPM, v2.6.0 nhúng yêu cầu sinh thẻ <session_memory> (<=300 tok) vào cuối cùng lượt gọi LLM và bóc tách ở server bằng SessionMemoryStreamFilter (0 RPM phát sinh thêm). Khi người dùng đính kèm file tạm trong chat (TTL 24h), vector float32 được lưu vào cột BYTEA Postgres để tính cosine tại chỗ bằng NumPy và xóa gọn sau 24h, tuyệt đối không nhồi vào file FAISS chung của doanh nghiệp và tự động loại khỏi export RAGAS nhờ cờ has_attachment=true.",
      vsStandard: "Lý giải được sự lựa chọn công nghệ dựa trên bản chất luồng dữ liệu (1-way token streaming vs 2-way state sync) và chi phí tài nguyên.",
      followUpTrap: "Chuyện gì xảy ra nếu user bấm F5 tải lại trang trong lúc đang chat? -> Frontend lưu session_id hiện hành ở localStorage theo tenant+user và gọi lại /chat/history để nạp các lượt trong chat_turns."
    },
    {
      id: "E07",
      persona: "Hiring Manager (Concurrency & Testing Strategy)",
      title: "Pytest (80/80) và 59 Endpoint Tests đều PASS, vậy làm sao bạn vẫn phát hiện được lỗi HTTP 500 khi upload trong Tuần 1?",
      prompt: "Giải phẫu lỗi TOCTOU ở ingest_stress(duplicate=8) và phương án vá ở Tuần 2.",
      rubric: [
        { label: "Phân biệt test tuần tự (pytest) không lộ race condition vs stress test đồng thời (duplicate=8)", keywords: ["tuan tu", "dong thoi", "pytest", "duplicate=8", "stress"] },
        { label: "Giải thích TOCTOU: SELECT kiểm tra file_hash tách rời bước INSERT/COMMIT -> 7/8 luồng văng IntegrityError HTTP 500", keywords: ["toctou", "select", "commit", "7/8", "500", "integrityerror"] },
        { label: "Phương án sửa: bắt IntegrityError -> rollback DB + gọi FaissService.remove_vectors bù trừ + trả HTTP 409", keywords: ["409", "rollback", "remove_vectors", "bu tru"] },
        { label: "Phân biệt được lỗi dương tính giả của verify() (total_found==0 -> đối chiếu document_id/marker)", keywords: ["total_found", "false negative", "marker", "document_id"] }
      ],
      modelAnswer: "Toàn bộ 80 bài pytest chạy tuần tự từng request nên bước SELECT check trùng file_hash luôn chặn gọn ở request thứ hai. Chỉ khi dùng ingest_stress.py bắn 8 request chứa cùng tệp vào cùng một mili-giây mới lộ lỗi TOCTOU: cả 8 luồng đều đi qua bước SELECT thấy chưa tồn tại, luồng 1 commit được (201) còn 7 luồng sau đụng ràng buộc UNIQUE(tenant_id, file_hash) và nổ HTTP 500 IntegrityError! Sang Tuần 2, hướng sửa chuẩn là bọc try/except IntegrityError quanh commit để rollback DB, gọi FaissService.remove_vectors dọn ngay các vector mồ côi đã thêm vào FAISS và trả HTTP 409 Conflict. Đồng thời tôi cũng bóc tách được lỗi false negative trong hàm verify() của chính script test (kỳ vọng total_found==0 ở Tenant B thay vì check trực tiếp marker/document_id).",
      vsStandard: "Thể hiện tư duy kiểm thử thực chiến và phản xạ xử lý tính nhất quán giữa 2 kho lưu trữ (PostgreSQL <-> FAISS file).",
      followUpTrap: "Tại sao phải xóa vector FAISS khi PostgreSQL rollback? -> Để tránh vector 'mồ côi' không có dòng document_child_chunks tương ứng nằm lại làm rác file .index của tenant."
    },
    {
      id: "E08",
      persona: "DevOps Lead (CI/CD Registry & Production Incidents)",
      title: "Hãy kể quá trình xử lý một sự cố deploy lên production thật ở EKP và bài học rút ra so với việc test trên máy local?",
      prompt: "Nêu sự cố v2.6.1 (Alembic 38 ký tự), cơ chế Auto-Rollback ở deploy_vps.sh và bài học TLS v2.6.3.",
      rubric: [
        { label: "Chiến lược build GitHub Actions -> Docker Hub -> VPS chỉ pull (tránh OOM khi build trên 1 GB RAM)", keywords: ["github actions", "docker hub", "pull", "khong build"] },
        { label: "Sự cố v2.6.1: Alembic revision dài 38 ký tự đụng trần VARCHAR(32) của Postgres -> tự rollback về 2.6.0", keywords: ["38", "32", "varchar", "alembic", "rollback", "2.6.1"] },
        { label: "Cơ chế an toàn deploy_vps.sh (flock, không chạy down -v giữ volume, healthcheck 120s, tag :previous)", keywords: ["down -v", "volume", "health", "previous", "flock"] },
        { label: "Nêu thêm bài học v2.3.3 (check nhầm HTML 200 từ SPA) hoặc v2.6.3 (TLS Supabase 5.5-8s & JWT soak 15p)", keywords: ["html", "tls", "supabase", "15", "soak", "2.6.3"] }
      ],
      modelAnswer: "Trên VPS 1 GB RAM tuyệt đối không được docker build trực tiếp mà phải build ở GitHub Actions, đẩy image gắn tag APP_VERSION lên Docker Hub rồi VPS chỉ pull về. Ở bản v2.6.1, dù test local bằng SQLite vẫn xanh, nhưng khi deploy lên PostgreSQL thật thì backend crash lúc chạy alembic upgrade head vì ID migration 0012 mới dài 38 ký tự vượt trần VARCHAR(32) của bảng alembic_version. Rất may script deploy_vps.sh có khóa flock, cấm dùng 'down -v' để giữ nguyên volume postgres_data/faiss_storage, và tự gắn tag :rollback-* khôi phục bản v2.6.0 khi cổng /health thất bại — sau đó tôi rút ngắn revision về 20 ký tự (0012_rls_external_db) ở v2.6.2 để vá dứt điểm. Ngoài ra tôi còn sửa các lỗi chỉ lộ ở mạng thật như PUBLIC_HEALTH_URL check nhầm trang HTML 200 (v2.3.3) và cold TLS tới Supabase mất 5.5–8s (v2.6.3).",
      vsStandard: "Thể hiện kinh nghiệm vận hành Production & Rollback an toàn thay vì chỉ chạy localhost.",
      followUpTrap: "Tại sao GitHub Actions chạy schedule theo phút ':00' hay bị trễ hoặc rớt slot như đã thấy? -> Vì phút chẵn :00 trùng giờ cao điểm toàn cầu của hàng triệu repo Free Tier trên GitHub; dời sang phút lẻ như :17 và :23 giúp giảm nghẽn hàng đợi cron."
    },
    {
      id: "E09",
      persona: "AI Evaluation Lead (RAGAS Local Methodology)",
      title: "Khi báo cáo điểm RAGAS (Golden 12 & HF-100) chấm bằng FastAPI ASGI local trên SQLite, bạn giải thích tính hợp lệ và giới hạn của phép đo này như thế nào?",
      prompt: "Bảo vệ phương pháp cô lập RAGAS local và chỉ rõ sự khác biệt giữa SQLite vs PostgreSQL.",
      rubric: [
        { label: "Các tầng RAG cốt lõi chạy thật 100%: Hierarchical chunk, gemini-embedding-001, FAISS, RRF, Filter 3 tầng, gemini-3.5-flash-lite", keywords: ["faiss", "rrf", "filter", "gemini", "that", "mode=\"real\"", "real"] },
        { label: "Chỉ rõ khác biệt nhánh Sparse: SQLite fallback ILIKE (OR) vs PostgreSQL GIN 'simple' (AND + ts_rank)", keywords: ["sqlite", "ilike", "or", "gin", "and", "ts_rank"] },
        { label: "Chỉ rõ SQLite không test RLS & độ trễ ~1.75s không đại diện tải DB đồng thời trên VPS", keywords: ["rls", "do tre", "latency", "db"] },
        { label: "Lý do cô lập local: tránh nhiễu lưu lượng nền để đo sạch chất lượng RAG (bắt bệnh nén 93.53%)", keywords: ["co lap", "nhieu", "93.5", "0.76"] }
      ],
      modelAnswer: "Mục tiêu của bài RAGAS là đo riêng chất lượng truy xuất + lọc + sinh câu trả lời của luồng RAG ở mode='real', không để bị nhiễu bởi tải k6 hay băng thông VPS. Toàn bộ thuật toán Chunking, gọi API Embedding thật, FAISS, RRF k=60, ContextFilter 3 tầng và Gemini LLM đều thực thi đúng code production; thậm chí script HF-100 lấy trực tiếp retrieved_chunks từ /chat/query để vừa tiết kiệm 100 lượt embedding API, vừa chấm đúng đoạn văn LLM thực sự nhận được. Tuy nhiên khi phản biện tôi luôn minh bạch 3 giới hạn của harness SQLite: (1) nhánh Sparse chạy fallback ILIKE (OR) thay vì Postgres GIN 'simple' (AND + ts_rank); (2) SQLite không test lớp RLS Postgres; (3) độ trễ trung bình 1.75s phản ánh thời gian gọi Google API chứ không phản ánh DB I/O dưới tải 60 VU (phần này đã đo riêng qua k6/UX Sim).",
      vsStandard: "Thể hiện tư duy khoa học trung thực — biết chính xác phép thử của mình chứng minh được gì và không chứng minh được gì.",
      followUpTrap: "Tại sao lại cần hai API key tách riêng (backend/.env cho LLM & Judge, .env_vu cho Embedding) khi chạy 100 câu HuggingFace? -> Vì Google Free Tier giới hạn embed_content_free_tier_requests = 1.000 chunk requests/ngày/key (531 chunk corpus + 100 query = 631 requests) nên tách key và lưu checkpoint DB/FAISS giúp hoàn thành trọn 100/100 câu mà không bị 429 làm mất tiến độ."
    },
    {
      id: "E10",
      persona: "Product Owner / Roadmap (Tuần 2–4 & Thương mại hóa)",
      title: "Nếu được cấp ngân sách thương mại và lượng user tăng vọt lên 10.000 người, kiến trúc EKP sẽ tiến hóa tiếp ra sao từ nền tảng hiện tại?",
      prompt: "Liên kết khắc phục Tuần 2 trước mắt và nâng cấp Stateful -> Stateless Scaling dài hạn.",
      rubric: [
        { label: "Khắc phục ngay Tuần 2: vá IntegrityError -> 409 Conflict (+ remove_vectors) & chỉnh ContextFilter từ 93.53% về 65–70%", keywords: ["409", "integrityerror", "65", "70", "93.5", "contextfilter"] },
        { label: "Tách trạng thái In-Memory (QuotaManager / LoginGuard) ra Redis để chạy đa worker / Pod", keywords: ["redis", "worker", "pod", "stateless", "horizontal"] },
        { label: "Chuyển FAISS local file sang Vector DB phân tán (Qdrant/Milvus/pgvector) khi nhiều node", keywords: ["qdrant", "pgvector", "milvus", "phan tan", "multi-node"] },
        { label: "Thêm Semantic Caching (hash kèm tenant_id + allowed_departments để không rò cache chéo)", keywords: ["semantic", "cache", "tenant_id", "department"] }
      ],
      modelAnswer: "Trước mắt trong Tuần 2, tôi đóng dứt điểm 2 lỗi Tuần 1 đã đo: bắt IntegrityError trả 409 Conflict kèm remove_vectors bù trừ trên FAISS, và chỉnh lại ngưỡng cắt tầng 3 trong ContextFilterPipeline về mức nén 65–70% để kéo Answer Relevancy trên HF-100 từ 0.7620 lên >= 0.85. Khi mở rộng lên hạ tầng trả phí đa máy chủ (giữ nguyên toàn bộ domain services vì đã tách theo interface sạch): (1) Đưa Token Bucket & LoginGuard ra Redis để scale ngang nhiều Uvicorn worker / Kubernetes Pods; (2) Thay FaissService local file bằng Qdrant hoặc pgvector phân tán (có thể kế thừa kỹ thuật quantization từ ARQ-RAG khi corpus phình lên hàng triệu vector); (3) Thêm Semantic Caching cho câu hỏi lặp lại nhằm hạ E2E < 1s và giảm 30–50% chi phí LLM — với lưu ý bắt buộc băm khóa cache kèm tenant_id và allowed_department_ids để không làm lộ câu trả lời giữa các phòng ban.",
      vsStandard: "Biết cách vừa vá lỗi hiện tại theo số liệu đo, vừa nâng cấp dần không phải viết lại hệ thống từ đầu.",
      followUpTrap: "Khi chuyển sang chạy đa Pod, tính năng ghi Telemetry & Session Memory có cần đổi kiến trúc không? -> Không, vì chúng đã lưu tập trung trong PostgreSQL 16 (có RLS) ngay từ đầu."
    },
    {
      id: "E11",
      persona: "AI Agent Lead (Kiến trúc MCP & SKILL)",
      title: "Nếu nhà tuyển dụng hỏi: 'MCP khác gì REST API, và AI Agent SKILL khác gì MCP? Hãy lấy ví dụ ngay từ dự án EKP của em.' Bạn trả lời thế nào trong 60 giây?",
      prompt: "Trình bày rõ JSON-RPC (initialize -> tools/list -> tools/call), Progressive Disclosure 3 tầng của SKILL và 4 tools + bảo mật MCP trong EKP.",
      rubric: [
        { label: "Ví von & phân biệt đúng MCP ('USB-C' chuẩn JSON-RPC cho AI tự khám phá tools/list + inputSchema) vs REST API cố định", keywords: ["usb-c", "json-rpc", "tools/list", "tu kham pha", "rest"] },
        { label: "Phân biệt đúng SKILL ('Sổ tay SOP' hướng dẫn quy trình với Progressive Disclosure 3 tầng, tiết kiệm context) vs MCP (cấp tool/data) vs AGENTS.md", keywords: ["skill", "progressive", "sop", "context", "agents.md", "so tay"] },
        { label: "Nêu đúng EKP MCP Server (/api/v1/mcp & /sse): handshake initialize, Bearer Token fail-closed cho tools/* và 4 tools (search, doc, list/query DB)", keywords: ["initialize", "bearer", "search_knowledge_base", "query_enterprise_db", "4 tool"] },
        { label: "Nhắc lớp bảo vệ Zero-Knowledge (PBKDF2 + AES-GCM không lưu secret) & SQL AST Guard (SELECT, allowed_tables, 50 dòng)", keywords: ["aes", "pbkdf2", "ast", "select", "allowed_tables", "50"] }
      ],
      modelAnswer: "REST API viết cho dev biết sẵn endpoint; còn MCP là 'cổng USB-C' chuẩn JSON-RPC 2.0 (initialize -> tools/list -> tools/call) giúp bất kỳ AI Agent nào cũng tự đọc inputSchema để gọi tool mà không cần code adapter riêng. Còn AI Agent SKILL lại nằm ở lớp khác: MCP là 'đôi tay/công cụ' thì SKILL là 'sổ tay quy trình chuyên môn (SOP)' dùng cơ chế Progressive Disclosure 3 tầng (chỉ nạp sẵn name+description nhỏ gọn, khớp việc mới đọc toàn bộ SKILL.md và scripts/) để Agent làm đúng quy trình mà không đốt Context Window, phân biệt với Project Rules luôn bật như AGENTS.md. Thực tế trong EKP (mcp/server.py & mcp.py), bước initialize/ping mở public để bắt tay, nhưng mọi tools/list và tools/call đều fail-closed bắt buộc Bearer Token dựng TenantContext, khóa Department ACL, và tool query_enterprise_db còn giải mã DSN AES-256-GCM trong RAM bằng tenant_secret không lưu DB kèm SQL Guard chỉ cho SELECT bảng thuộc allowed_tables, tối đa 50 dòng.",
      vsStandard: "Không đánh đồng MCP = API hay Skill = Prompt; nắm rành mạch cả lý thuyết AI Agent hiện đại lẫn code bảo mật Zero-Knowledge tự viết.",
      followUpTrap: "Tại sao EKP dùng HTTP POST + SSE thay vì stdio cho MCP Server? -> Vì EKP là SaaS đa khách thuê chạy trên VPS Cloud phục vụ nhiều Agent từ xa gửi kèm Bearer Token, trong khi stdio chỉ hợp MCP server chạy cục bộ dưới máy dev."
    },
    {
      id: "E12",
      persona: "DevOps / Platform Lead (CI/CD EKP vs Waterbase)",
      title: "Hãy giải thích quy trình CI/CD đầy đủ của EKP (từ lúc đẩy code tới khi chạy ổn trên VPS) và chỉ ra vì sao thiết kế đó vượt trội hơn cách deploy cũ của Waterbase.",
      prompt: "Nối ci.yml -> build.yml (APP_VERSION, Docker Hub) -> deploy_vps.sh (flock, không down -v, health JSON 120s, auto-rollback) -> phase3-ux-sim/load-tests.",
      rubric: [
        { label: "Nêu đủ CI (ci.yml chạy song song pytest + npm run build) & CD (build.yml build trên GitHub Runner đẩy tag APP_VERSION, cấm latest)", keywords: ["ci.yml", "pytest", "build.yml", "app_version", "latest"] },
        { label: "So sánh đúng với Waterbase (deploy-prod.yml chạy docker-compose --build trực tiếp trên server -> sẽ làm OOM VPS 1 GB RAM)", keywords: ["waterbase", "oom", "1 gb", "tren server", "pull"] },
        { label: "Nêu an toàn của deploy_vps.sh (flock lock, kiểm tra đĩa 512MB, cấm down -v, chờ health JSON 'healthy' 120s, auto rollback :rollback-*)", keywords: ["flock", "down -v", "healthy", "120", "rollback"] },
        { label: "Nhắc lưu ý kiến trúc: rollback image không rollback migration DB -> phải viết migration tương thích ngược, cộng cron :17/:23", keywords: ["tuong thich nguoc", "migration", "17", "23", "cron"] }
      ],
      modelAnswer: "Ở dự án cũ Waterbase, ci.yml test 7 microservices theo matrix rồi deploy-prod.yml SSH thẳng vào server chạy docker-compose up -d --build. Cách đó bất khả thi trên VPS GCP 1.0 GB RAM của EKP vì bước build Vite/pip sẽ gây OOM ngay lập tức. Do vậy CI/CD của EKP tách rạch ròi: (1) ci.yml chặn PR bằng pytest + Vite build; (2) build.yml build Docker image ngay trên GitHub Runner, ép gắn tag bất biến theo APP_VERSION trong version.py (cấm ':latest', kiểm tra Docker Hub chống ghi đè) rồi đẩy lên Registry; (3) Runner SSH vào VPS chạy deploy_vps.sh có khóa flock tránh đè tiến trình, tuyệt đối không dùng 'down -v' để bảo vệ Postgres/FAISS, chờ endpoint /health trả JSON 'healthy' (tránh bẫy HTML 200 từ SPA fallback), và tự động tag ảnh cũ ':rollback-*' để quay lui nếu lỗi — với nguyên tắc migration DB phải tương thích ngược. Ngoài ra, phase3-ux-sim.yml (:17) và load-tests.yml (:23) chạy định kỳ từ Runner ngoài để đo kiểm mà không ăn RAM VPS.",
      vsStandard: "Thấy rõ tư duy Production Ops trưởng thành từ kinh nghiệm làm thật giữa hai dự án, biết cả giới hạn rollback schema lẫn bẫy cron :00.",
      followUpTrap: "Nếu deploy vừa xong mà bước chạy alembic upgrade head lỡ đổi xóa mất cột cũ trước khi container lỗi, auto-rollback container có cứu được không? -> Không hoàn toàn! Chính vì deploy_vps.sh ghi rõ rollback image không rollback migration DB nên mọi migration tăng phiên bản phải tuân thủ nguyên tắc tương thích ngược (expand-contract)."
    },
    {
      id: "E13",
      persona: "Hiring Manager (Pitch 60 giây chuẩn High-Level theo góp ý CV)",
      title: "Hãy giới thiệu dự án EKP trong 45–60 giây ở mức high-level để nhà tuyển dụng nắm ngay giá trị kỹ thuật mà không bị ngợp chi tiết vụn.",
      prompt: "Luyện cấu trúc 3 phần: Bài toán ($0 / 1 GB RAM) -> Kiến trúc & tối ưu -> Kết quả thực chiến & giới hạn trung thực.",
      rubric: [
        { label: "Nêu đúng bài toán: Multi-tenant RAG & MCP SaaS chạy thật trên VPS 1 GB RAM / $0", keywords: ["1 gb", "vps", "multi-tenant", "0", "saas"] },
        { label: "Nêu được trụ cột kiến trúc high-level (FastAPI + PostgreSQL RLS + FAISS mmap + nén ngữ cảnh)", keywords: ["fastapi", "rls", "mmap", "nen", "context"] },
        { label: "Nêu 1-2 con số cốt lõi (giảm ~40% token, RAGAS faithfulness 1.00, 91 tests / 59 endpoint / k6 60 VU)", keywords: ["40", "1.00", "faithfulness", "60 vu", "91", "59"] },
        { label: "Nêu bài học thực chiến vá lỗi (pool 60 VU / auto-rollback) mà không đọc lan man tên hàm", keywords: ["pool", "rollback", "va", "su co"] }
      ],
      modelAnswer: "EKP là nền tảng RAG và MCP đa người thuê em tự thiết kế và deploy thật trên VPS miễn phí 1 GB RAM của Google Cloud. Để vừa giữ chi phí $0 vừa đảm bảo cách ly dữ liệu doanh nghiệp, em chọn kiến trúc một worker FastAPI kết hợp PostgreSQL 16 (kiêm Row-Level Security, Full-Text Search và hàng đợi) và FAISS ánh xạ đĩa mmap — bỏ hoàn toàn Redis hay Vector DB rời. Em cũng xây dựng bộ lọc nén ngữ cảnh 3 tầng giúp giảm khoảng 40% token đầu vào với RAGAS faithfulness đạt 1.00, đồng thời mở rộng thêm ReAct MCP Client cho phép agent đọc DB ngoài hoặc repo GitHub qua cơ chế kiểm soát quyền chặt chẽ. Qua quá trình vận hành thật với k6 tải 60 VU và 91/59 bài test tự động, em từng tự phát hiện và vá dứt điểm lỗi cạn connection pool cũng như kiểm chứng auto-rollback không mất dữ liệu.",
      vsStandard: "Súc tích, đúng trọng tâm AI Systems & Backend, show được năng lực giải quyết bài toán thực tế mà không khoe chi tiết vụn.",
      followUpTrap: "Em đánh giá EKP nghiêng về RAG Systems hay Agentic AI? -> Trọng tâm cốt lõi của EKP là AI Systems & RAG Production (truy xuất lai, nén ngữ cảnh, cách ly dữ liệu, đánh giá RAGAS); phần ReAct + MCP là lớp mở rộng có kiểm soát (bounded loop, HITL) để kết nối công cụ ngoài an toàn."
    },
    {
      id: "E14",
      persona: "AI Systems Lead (Agent Loop v2.7.1, SSRF & Auto GitHub Repo)",
      title: "Trong bản v2.7.1, bạn thiết kế luồng Chat + AI Agent hợp nhất (fast vs high) và tính năng dán trực tiếp link repo GitHub như thế nào để vừa nhẹ RAM vừa an toàn?",
      prompt: "Giải thích Router effort=fast|high, ReAct thuần asyncio 6 trường, Async SSRF Guard, HITL token và parse_github_repo_url + Git Trees.",
      rubric: [
        { label: "Hợp nhất effort='fast' (1-step RAG 1 RPM hoặc <=2 bước MCP) vs 'high' (<=5 bước ReAct thuần asyncio)", keywords: ["fast", "high", "1 rpm", "5 buoc", "react"] },
        { label: "Nêu 6 trường trạng thái + đóng DB pool trước LLM I/O + cổng _MAX_INFLIGHT_AGENTS=4", keywords: ["6 truong", "db.close", "pool", "4"] },
        { label: "Nêu đủ phòng thủ MCP ngoài: Async SSRF Guard (169.254.169.254), HITL write_approval_token, nén & bọc <observation untrusted>", keywords: ["ssrf", "169.254", "write_approval", "observation", "untrusted"] },
        { label: "Giải thích Auto GitHub Repo URL: parse_github_repo_url() -> REST Adapter + Git Trees fallback (0 PAT nếu public, không clone đĩa)", keywords: ["github", "git trees", "pat", "public", "rest"] }
      ],
      modelAnswer: "Thay vì cài LangChain làm nặng container 350 MB RAM, em tự viết AgentOrchestrator thuần asyncio + httpx hợp nhất ngay trên /chat/query và /chat/stream qua tham số effort. Ở chế độ fast không gắn MCP ngoài, hệ thống đi thẳng đường RAG 1 bước (tốn đúng 1 RPM); khi chọn high hoặc gắn link MCP ngoài, Agent chạy vòng lặp ReAct hữu hạn (<=2 bước ở fast, <=5 bước ở high), phát đủ 6 trường trạng thái (context, plan, task, pretask_result, tool_list, status), đóng kết nối Postgres trước khi chờ Cloud LLM và giới hạn tối đa 4 agent song song. Về bảo mật, mọi link ngoài qua Async SSRF Guard chặn IP nội bộ/metadata và cấm redirect; tool ghi mặc định bị chặn nếu thiếu write_approval_token dùng 1 lần gắn jti và args_sha256; còn kết quả trả về được nén tới 97.3% và bọc thẻ <observation untrusted='true'>. Riêng với GitHub v2.7.1, hàm parse_github_repo_url() nhận diện trực tiếp URL web repo để định tuyến qua REST Adapter và tự fallback sang Git Trees API cho repo public không cần PAT mà không phải clone code về VPS.",
      vsStandard: "Chứng minh làm chủ hoàn toàn kiến trúc Agent tự viết từ network/SSRF, quota tới Prompt Injection.",
      followUpTrap: "Tại sao github_search_code cần fallback sang Git Trees API khi người dùng không nhập PAT? -> Vì endpoint /search/code của GitHub REST API bắt buộc xác thực (trả 401 nếu thiếu token), trong khi /git/trees/HEAD?recursive=1 đọc được công khai cho repo public."
    },
    {
      id: "E15",
      persona: "Examiner / Tech Lead (Benchmark 4 Trụ cột & Giới hạn Production)",
      title: "Dựa trên kết quả chạy thật v2.7.1 (91 pytest, 59 endpoint, benchmark --mode real Local & VPS), bạn tự đánh giá EKP đang ở mức sẵn sàng nào và còn điểm yếu gì cần khắc phục?",
      prompt: "Trình bày các chỉ số thật v2.7.1 (token savings, Tool Selection/Schema/Guardrail 100%, RAGAS Agent 1.0 trên VPS) và nêu thẳng 4 giới hạn còn tồn tại.",
      rubric: [
        { label: "Nêu đúng số liệu v2.7.1: 91/91 pytest, 59/59 endpoint, Fast savings ~40-42%, MCP obs 97.3%, Tool/Schema/Guardrail 100%", keywords: ["91", "59", "40", "41.95", "97.3", "100%"] },
        { label: "Nêu kết quả VPS thật v2.7.1: High Agent RAGAS 1.0/1.0/1.0/1.0, test live GitHub repo đạt 2 bước (1.517 tok)", keywords: ["1.0", "vps", "github", "1517", "2 buoc"] },
        { label: "Trung thực nêu lỗi/giới hạn hiện tại: TOCTOU duplicate=8 (HTTP 500), nén 93.53% HF-100 (AR=0.7620)", keywords: ["duplicate=8", "toctou", "93.53", "0.7620", "hf-100"] },
        { label: "Nêu giới hạn vận hành: Free Tier retry 108s 5xx, 1 worker + In-Memory Quota/LoginGuard reset khi restart", keywords: ["108", "free tier", "in-memory", "worker", "redis"] }
      ],
      modelAnswer: "Về mức độ sẵn sàng, EKP v2.7.1 đã đạt chuẩn Production MVP để demo hoặc phục vụ nhóm/doanh nghiệp nhỏ trên VPS $0: 91/91 pytest và 59/59 endpoint đều xanh, đánh giá 4 trụ cột ở mode='real' đạt 100% Tool Selection, Schema 6-Field và Guardrails, Fast RAG tiết kiệm 39.9–41.95% token, High Agent trên VPS đạt 1.0/1.0/1.0/1.0 RAGAS và gắn link repo GitHub không PAT chạy thành công trong 2 bước (1.517 tokens). Tuy nhiên để bán thương mại SLA cao cho doanh nghiệp lớn, tôi luôn minh bạch 4 điểm cần nâng cấp tiếp: (1) Vá race condition TOCTOU khi upload trùng 8 luồng (hiện nổ HTTP 500 IntegrityError cần đổi sang bắt lỗi trả 409 + dọn vector FAISS); (2) Tinh chỉnh ngưỡng ContextFilter trên văn bản dài tiếng Anh (từng nén 93.53% ở HF-100 làm AR xuống 0.7620); (3) Thoát trần Google Free Tier (từng ghi nhận 1 lượt 5xx ở 108s khi chạm retry liên tiếp); (4) Tách QuotaManager/LoginGuard sang Redis để mở rộng đa worker.",
      vsStandard: "Thái độ kỹ sư trưởng thành: bảo vệ được thành quả bằng số liệu đo thật và dám nhìn thẳng vào nút thắt kiến trúc.",
      followUpTrap: "Tại sao trong cùng bộ dữ liệu, Fast RAG trên VPS có lúc Context Precision = 0.50 nhưng Recall & Faithfulness vẫn đạt 1.00? -> Vì Top-K trả 2–3 đoạn trong đó có 1 đoạn phụ ít liên quan hơn xếp xen kẽ (CP=0.5), nhưng Parent Chunk chứa đáp án vẫn có mặt đầy đủ (CR=1.0) và LLM chỉ bám sát đoạn đúng để trả lời chính xác (F=1.0, AR=1.0)."
    }
  ]
};
