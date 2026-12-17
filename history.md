# History — các thay đổi theo phiên bản

Tài liệu này ghi lại thay đổi kỹ thuật và lỗi đã sửa theo từng phiên bản.
Nguồn chuẩn của version backend là `backend/app/core/version.py`.

---

## 3.1.3 — 2026-12-17

**Trạng thái:** đã code + `pytest` (`106 passed`) + kiểm thử `k6` ESM syntax & `study_guide_web` Playwright Chromium (nâng từ `3.1.2` lên `3.1.3`).

### Vá triệt để lỗi cạn Connection Pool, bão Bcrypt Login & Backpressure 60 VU (`k6 saturation.js`)

- **Bối cảnh sự cố (từ log `k6 saturation.js` ngày `2026-12-15` UTC ở đỉnh 60 VUs):**
  - Vượt ngưỡng `server_errors < 10` với `88` lỗi `5xx` (`search`: `80`, `chat`: `8`), cộng thêm `3` lỗi `login` (`2` HTTP `500` và `1` Nginx `502 Bad Gateway`), độ trễ `p(95) = 38.96s`, `max = 56.99s`.
  - **3 nguyên nhân gốc phát hiện trong mã nguồn:**
    1. **Bão Bcrypt Login ngay từ `k6`:** `load_tests/k6/saturation.js` và `spike.js` gọi `pickEmployee()` ngẫu nhiên ở mỗi iteration (`sleep(0.2)`), trong khi `load_tests/k6/common.js` chỉ lưu 1 biến `session` đơn -> miss cache ~90% và gọi lại `POST /api/v1/auth/login` (Bcrypt `rounds=12`) liên tục dưới 60 VUs.
    2. **Giữ `AsyncSession` qua CPU nặng & I/O mạng:** `AuthService.authenticate()` và `AuthService.register()` giữ DB connection suốt lúc chạy `verify_password`/`hash_password` (Bcrypt ~200ms+ CPU); `ChatService.process_query()` giữ `db` qua `EmbeddingService.get_embedding()` và `LLMService.generate_answer()`; `StreamingChatService.stream_response()` giữ `db` qua `EmbeddingService.get_embedding()`.
    3. **Thứ tự `Depends` của FastAPI:** `search.py`, `agent.py` và `chat.py` kiểm tra `_MAX_INFLIGHT_*` bên trong thân hàm **SAU** khi FastAPI đã chạy `Depends(get_current_tenant_context)` và `Depends(get_db)`, khiến request tràn hàng đợi làm cạn `pool_size=12 + max_overflow=6` (`pool_timeout=15s`) trước khi kịp nhận `429`.

- **Khắc phục kỹ thuật:**
  - **Backend Bulkhead & CPU Limiter (`backend/app/core/concurrency.py`):** Thêm `InflightGate` (`search_gate=8`, `chat_gate=12`, `agent_gate=8`, `auth_login_gate=16`), `InflightSlot.handoff()` + `wrap_stream_with_slot()` cho `StreamingResponse`, và `CpuConcurrencyLimiter(max_concurrent=4)` (dùng `WeakKeyDictionary` theo event loop để an toàn đa loop test).
  - **Đưa cổng `429 Retry-After: 2` lên trước `Depends(get_db)`:** Áp dụng tại `backend/app/api/v1/endpoints/auth.py` (`/login`, `/register`), `search.py` (`/hybrid`), `agent.py` (`/query`, `/stream`) và `chat.py` (`/query`, `/stream`).
  - **Giải phóng DB Connection Pool sớm trên PostgreSQL:**
    - `backend/app/services/auth_service.py`: dùng `db.expunge(user)` + `await db.close()` (chỉ trên dialect `postgresql`) trước khi chạy `auth_bcrypt_limiter.run_in_thread(verify_password, ...)` / `hash_password`.
    - `backend/app/services/chat_service.py` & `streaming_service.py`: gọi `await db.close()` (PostgreSQL) trước `EmbeddingService.get_embedding()` và (trong `ChatService.process_query`) trước `LLMService.generate_answer()`.
    - `backend/app/core/database.py`: bỏ lệnh `raise` thừa trong `get_db()`.
  - **Load Test Scripts (`load_tests/k6/common.js`, `saturation.js`, `spike.js`):** Cache token theo `Map` `sessionsByEmail`, thêm `pickEmployeeForVu()` giữ mỗi VU cố định với 1 employee thay vì spam `/auth/login`, và xử lý retry `429` theo `Retry-After` + ghi nhận `serverErrors` nếu `login` trả `5xx`.
  - **Kiểm thử & Version:** Thêm `backend/tests/test_backpressure_and_pool.py` (5 unit tests cho 429 trước `get_db`, streaming slot lifecycle và thứ tự `db.close()` trước Bcrypt/Embedding/LLM); nâng `APP_VERSION = "3.1.3"` trong `backend/app/core/version.py`.

---

## 3.1.2 — 2026-12-14

**Trạng thái:** đã code + pytest (`101` tests) + frontend build (nâng từ `3.1.1` lên `3.1.2`).

### Phân trang Cursor 20 lượt cho Lịch sử Chat & Trải nghiệm Cuộn kiểu Messenger

- **Backend (`backend/app/schemas/chat.py`, `backend/app/services/chat_history_service.py`, `backend/app/api/v1/endpoints/chat.py`):**
  - `GET /api/v1/chat/history` mặc định `limit = 20` (thay cho `50`) và bổ sung keyset cursor `(before_created_at, before_id)` cùng `has_more`, `next_before_created_at`, `next_before_id` để phân trang không trùng/sót kể cả khi nhiều lượt trùng timestamp.
- **Frontend (`frontend/src/lib/types.ts`, `frontend/src/lib/api.ts`, `frontend/src/pages/ChatPage.tsx`):**
  - Tải 20 lượt gần nhất khi mở tab Trợ lý tri thức và cuộn thẳng xuống tin mới nhất ở đáy (`useLayoutEffect`).
  - Cuộn lên gần đỉnh (`scrollTop < 72`) hoặc bấm **"Xem 20 lượt cũ hơn"** để nạp tiếp từng trang 20 lượt và giữ nguyên vị trí đang đọc.

---

## 3.1.1 — 2026-12-14

**Trạng thái:** fallback an toàn từ `3.1.0` về tập tính năng ổn định `3.0.3` (chỉ gỡ Google Workspace OAuth2).

### Gỡ bỏ Google Workspace OAuth2 MCP (`v3.1.0`) & Dọn schema DB an toàn qua Alembic

- **Lý do:** Quy trình cấu hình Google Auth Platform OAuth Consent Screen / Test Users / App Verification cho tài khoản `@gmail.com` cá nhân phức tạp ngoài luồng vận hành mong muốn.
- **Khắc phục:**
  - `git revert` sạch mã nguồn Google Workspace OAuth2, `google_mcp`, Privacy Shield (`ephemeral_privacy` / `is_private_context`), `IntegrationsPage` (`/integrations`) và `GoogleOAuthCallbackPage` (`/oauth/google/callback`) từ commit `c39ebf2`.
  - **Giữ nguyên toàn bộ nền tảng ổn định của `3.0.3`:** Rust PyO3 (`ekp_native` `v3.0.0`), Multi-model Fallback (`v3.0.1`), lưu lịch sử Agent Loop vào `chat_turns` (`v3.0.2`), ReAct Agent Loop (`fast` / `high`), Enterprise Database MCP (`sqlparser-rs` AST Guard), GitHub Public Repo MCP và Custom HTTP MCP Server (`attached_servers`).
  - **An toàn Migration trên VPS (`backend/alembic/versions/0015_drop_google_workspace_oauth.py`):** Giữ lịch sử `0014_google_workspace_oauth` và bổ sung migration `0015_drop_google_oauth` chạy idempotent khi container khởi động (`alembic upgrade head`) để dọn sạch bảng `user_google_connections`, `tenant_google_oauth_configs` cùng cột `chat_turns.is_private_context` trên PostgreSQL VPS đã deploy `3.1.0`.
  - **Version:** Đặt `APP_VERSION = "3.1.1"` trong `backend/app/core/version.py` để tạo tag mới sạch trên Docker Hub và đồng bộ `git pull --ff-only` trên VPS.

---

## 3.0.3 — 2026-12-09

**Trạng thái:** đã code + pytest verification (nâng từ `3.0.2` lên `3.0.3`).

### Sửa lỗi `get_document_context` nhận tên tài liệu & ép tổng hợp ở bước cuối Agent Loop

- **Vấn đề:** Khi LLM gọi `get_document_context` bằng tiêu đề tài liệu (ví dụ `"EKP-doc (1)"`) thay vì UUID, MCP Server báo lỗi `MCP Error (-32602): document_id không đúng định dạng UUID`; đồng thời ở bước cuối `max_steps`, mô hình không được nhắc bắt buộc tổng hợp `final_answer` nên dễ chạm `max_steps_reached`.
- **Khắc phục:**
  - `backend/app/mcp/server.py`: cho phép `get_document_context` tra cứu fallback theo `Document.title` / `Document.file_name` khi đầu vào không phải UUID (vẫn khóa chặt `tenant_id`, `department_scope` và PostgreSQL RLS).
  - `backend/app/agent/orchestrator.py`: bổ sung chỉ thị ép `action='final_answer'` tại bước cuối cùng (`step == max_steps`) khi đã có observation, và lọc bỏ dòng `MCP Error` khỏi tóm tắt dự phòng nếu đã có dữ liệu hợp lệ.
  - `backend/app/api/v1/endpoints/agent.py`: nâng `_MAX_INFLIGHT_AGENTS` từ `4` lên `8` nhờ `ContextFilterPipeline` đã chạy Rust PyO3 không chặn GIL và tích hợp Multi-Model Fallback.
  - `backend/app/core/version.py`: nâng `APP_VERSION = "3.0.3"`.

---

## 3.0.2 — 2026-12-09

**Trạng thái:** đã code + pytest verification (nâng từ `3.0.1` lên `3.0.2`).

### Lưu lịch sử hội thoại Agent Loop vào `chat_turns`

- **Vấn đề:** Khi `/api/v1/chat/query` hoặc `/api/v1/chat/stream` rẽ sang nhánh `AgentOrchestrator` (`effort="high"` hoặc gắn link MCP ngoài), hệ thống chưa ghi lượt hỏi đáp vào bảng `chat_turns` nên lịch sử Agent không hiển thị lại trong `/api/v1/chat/history` sau khi tải lại trang.
- **Khắc phục:**
  - `backend/app/api/v1/endpoints/chat.py`: thêm `_persist_agent_turn()` gọi `ChatHistoryService.record_turn()` (tách session PostgreSQL ngắn sau khi đóng pool chính, gắn lại `rls` contextvars) cho cả `/chat/query` lẫn sự kiện `done` của `/chat/stream`, trả kèm `session_id` và tạo `session_memory` cho câu hỏi nối tiếp.
  - `backend/tests/test_agent_loop_mcp.py`: thêm `test_unified_chat_agent_turns_are_saved_in_history`.
  - `backend/app/core/version.py`: nâng `APP_VERSION = "3.0.2"`.

---

## 3.0.1 — 2026-12-09

**Trạng thái:** đã build/deploy + pytest verification (nâng từ `3.0.0` lên `3.0.1`).

### Sửa lỗi gọi Gemma 4 26B trong Agent Loop, lọc `• Question:` & Multi-Model Fallback

- **Vấn đề:** Khi `.env` cấu hình `LLM_MODEL=gemma-4-26b-a4b-it`, `AgentOrchestrator._reason_step()` gắn `"responseMimeType": "application/json"` vào `generationConfig`, nhưng các model Gemma trên Google API không hỗ trợ JSON mode nên trả `HTTP 400` (dẫn tới thông báo `Không thể kết nối tới Cloud LLM Inference API trong Agent Loop`). Ngoài ra `PromptService._REASONING_START` chỉ bắt `user question:` nên vẫn lọt dòng `• Question:` ở một số câu trả lời Gemma, và `LLM_MODEL` mới chỉ nhận 1 model đơn lẻ chưa có fallback.
- **Khắc phục:**
  - `backend/app/core/config.py`: thêm `Settings.llm_model_candidates` phân tách `LLM_MODEL` theo dấu phẩy (ví dụ `gemini-3.5-flash-lite,gemma-4-26b-a4b-it`) để thử lần lượt theo thứ tự ưu tiên.
  - `backend/app/services/llm_service.py` & `backend/app/agent/orchestrator.py`: hỗ trợ Multi-Model Fallback cho cả RAG (`generate_answer`, `stream_answer` khi chưa emit token) lẫn từng bước của Agent Loop; tự động bỏ `responseMimeType` khi model là `gemma-*` và hạ cấp payload nếu gặp `HTTP 400`.
  - `backend/app/services/prompt_service.py`: mở rộng `_REASONING_START` bắt cả `• Question:` và `Context:`.
  - `backend/app/core/version.py`: nâng `APP_VERSION = "3.0.1"`.

---

## 3.0.0 — 2026-12-09

**Trạng thái:** đã code + Rust `cargo test` + `pytest` verification với `ekp_native` active (nâng từ `2.7.2` lên `3.0.0`).

### Chuyển đổi 3 lõi CPU/RAM thuần Python sang Rust PyO3 (`ekp_native`)

- **Kiến trúc Hybrid (Python FastAPI + Rust PyO3 Wheel):** Giữ nguyên FastAPI, SQLAlchemy 2.0, FAISS `mmap` và Agent Orchestrator bằng Python; biên dịch 1 crate Rust (`backend/rust_core/`, đóng gói wheel bằng `maturin` với `abi3-py312` và `py.allow_threads` để nhả GIL thực sự) cho 3 điểm nóng tốn CPU/RAM/rủi ro Regex:
  1. **Document Parser & Chunking (`backend/rust_core/src/ingest.rs`, `backend/app/services/parsers.py`, `chunking_service.py`):** Dùng `calamine` đọc XLSX/XLS trực tiếp trên `&[u8]`, `zip + quick-xml` stream DOCX, `lopdf` cho PDF (tự động fallback `pypdf` khi gặp PDF CMap/font bất thường), kèm `sha2`, `clean_extracted_text` và `hierarchical_chunk`.
  2. **Context Filtering Pipeline 3 tầng (`backend/rust_core/src/context_filter.rs`, `backend/app/services/context_filter.py`):** Chuyển toàn bộ chuẩn hóa text, tách câu, khử trùng lặp, khớp từ khóa/bigram tiếng Việt UTF-8 và cắt ngân sách token (`filter_and_compress_candidates`, `compress_plain_text`) sang Rust.
  3. **SQL Read-Only AST Guard (`backend/rust_core/src/sql_guard.rs`, `backend/app/services/external_db_service.py`):** Thay thế Regex guard bằng phân tích AST thật sự qua `sqlparser-rs` (hỗ trợ PostgreSQL/MySQL/SQLite, cho phép CTE `WITH` và từ khóa nằm trong string literal, duyệt đệ quy mọi subquery/JOIN để kiểm tra `allowed_tables`, chặn `INTO`/`FOR UPDATE`/multi-statement/comment, và ép `LIMIT <= 50` trực tiếp trên AST).
- **Cầu nối & Docker Production (`backend/app/services/native_bridge.py`, `Dockerfile`, `docker-compose.registry.yml`):**
  - Thêm Stage `rust-builder` (`python:3.12-slim` + `rustup` + `maturin`) vào `Dockerfile` để compile wheel khi build image (không mang `rustc`/`cargo` vào image runtime và không build trên VPS `e2-micro`).
  - Bật `EKP_REQUIRE_NATIVE=true` trong `docker-compose.registry.yml` (fail-closed nếu thiếu extension) và giữ fallback Pure Python linh hoạt khi dev local chưa cài Rust.
- **Kiểm thử:** Thêm `cargo test --lib` (11 tests trong `backend/rust_core`) và `backend/tests/test_rust_native_v3.py`.

---

## 2.7.2 — 2026-12-09

**Trạng thái:** đã code + pytest verification (nâng từ `2.7.1` lên `2.7.2`).

### Tối ưu Context Prompt trong Agent Loop (giảm token & không rò rỉ metadata nội bộ)

- **Vấn đề:** Ở mỗi vòng lặp suy luận (`build_step_prompt()`), `state.context` chứa các trường nội bộ (`tenant_id`, `user_id`, `allowed_departments`, URL `attached_mcp_servers`, `db_connector_id`) bị serialize trực tiếp vào prompt gửi lên Cloud LLM dù Backend đã tự cô lập quyền theo từng coroutine/SSE connection (`TenantContext`, PostgreSQL RLS `contextvars`, và `MCPClient.call_tool()`).
- **Khắc phục kỹ thuật:**
  - `backend/app/core/version.py`: nâng `APP_VERSION` từ `"2.7.1"` lên `"2.7.2"`.
  - `backend/app/agent/orchestrator.py`: thêm `AgentOrchestrator._build_llm_context()` để lọc `[CONTEXT]` gửi tới LLM chỉ còn thông tin suy luận tối thiểu (`query`, `github_repo` nếu có, cờ `external_db_attached` thay cho UUID connector; chỉ giữ `effort`/`max_steps` ở bước 1 và bỏ ở các bước lặp tiếp theo). Toàn bộ `agent_context` đầy đủ vẫn được giữ lại trên `AgentLoopState` cho luồng SSE `agent_step` và audit trace nội bộ.
  - `backend/tests/test_agent_loop_mcp.py`: bổ sung `test_build_step_prompt_strips_internal_tenant_metadata` xác minh prompt LLM ở các bước không chứa `tenant_id`, `user_id`, `allowed_departments`, `db_connector_id` hay URL MCP nội bộ.

---

## 2.7.1 — 2026-12-05

**Trạng thái:** đã code + pytest verification (nâng từ `2.7.0` lên `2.7.1`).

### Tự động nhận diện link GitHub Repository (`https://github.com/owner/repo`)

- **Vấn đề ở `2.7.0`:** Khi người dùng dán thẳng URL web của repository GitHub (`https://github.com/owner/repo`) vào ô **Link MCP**, `MCPClient` vẫn gửi JSON-RPC 2.0 `POST initialize` / `tools/list` tới trang HTML của GitHub và báo lỗi kết nối.
- **Khắc phục kỹ thuật:**
  - `backend/app/agent/mcp_client.py`: thêm `parse_github_repo_url()` nhận diện URL `https://github.com/<owner>/<repo>` (hỗ trợ `.git` / nhánh con) kèm chặn traversal/`query`/`fragment` và đường dẫn hệ thống (`/settings`, `/orgs`...); tự động định tuyến cả `probe_remote_server()`, `list_all_tools()` lẫn `call_tool()` qua **Read-Only GitHub REST Adapter**; bổ sung fallback `GET /repos/{owner}/{repo}/git/trees/HEAD?recursive=1` cho `github_search_code` để đọc trực tiếp repository **Public** mà không cần PAT; bỏ ép `ref=main` mặc định trong `github_get_file` để hỗ trợ cả repo nhánh `master`.
  - `backend/app/services/external_mcp_service.py`: kiểm tra `parse_github_repo_url()` trước khi lưu link GitHub vào `external_mcp_servers`.
  - `backend/app/agent/orchestrator.py`: tự điền `default_repo` khi gọi tool của GitHub repo link đã gắn.
  - `frontend/src/pages/McpConnectorsPage.tsx` & `ChatPage.tsx`: cập nhật mô tả và placeholder hỗ trợ dán trực tiếp link repo GitHub hoặc URL MCP Server.
  - `backend/tests/test_agent_loop_mcp.py`: thêm test `test_pasting_github_repo_url_routes_to_readonly_rest_adapter`.

---

## 2.7.0 — 2026-12-05

**Trạng thái:** đã code + pytest verification (thêm AI Agent Loop & MCP Client, nâng từ `2.6.4` lên `2.7.0`).

### So sánh với phiên bản `2.6.4` & Bổ sung AI Agent Loop (GitHub MCP + Database MCP)

- **Điểm khác biệt cốt lõi so với `2.6.4`:**
  - Ở `2.6.4`, hệ thống mới đóng vai trò **MCP Server** (`backend/app/mcp/server.py`) chờ AI Client bên ngoài gọi vào, và luồng hỏi đáp nội bộ mới chạy RAG một lượt (`/api/v1/chat/query`).
  - Lên `2.7.0`, hệ thống bổ sung thêm vai trò **AI Agent Orchestrator & MCP Client** thuần Python `asyncio` + `httpx` (không cài LangChain/CrewAI để giữ trần 1.0 GB RAM), cho phép Agent tự lập kế hoạch, gọi đa công cụ qua **Database MCP** + **GitHub MCP**, quan sát kết quả và lặp suy luận đến khi đủ dữ kiện.
- **Thay đổi kỹ thuật:**
  - `backend/app/core/version.py` & `backend/app/core/config.py`: nâng `APP_VERSION = "2.7.0"`; thêm `AGENT_MAX_STEPS=5`, `AGENT_MAX_TOOL_CALLS_PER_STEP=3`, `AGENT_TOOL_TIMEOUT_SEC=15.0`, `GITHUB_MCP_DEFAULT_URL`.
  - `backend/app/schemas/agent.py`: định nghĩa `AgentLoopState`, `AgentToolCall`, `AgentQueryRequest`, `AgentQueryResponse`. Ở **mỗi vòng lặp**, Agent bắt buộc gửi đủ 6 trường trạng thái cả vào prompt LLM lẫn qua SSE `agent_step`: `context`, `plan`, `task`, `pretask_result`, `tool_list`, `status`.
  - `backend/app/agent/mcp_client.py`: cài đặt `MCPClient` JSON-RPC 2.0 (`initialize` ➔ `tools/list` ➔ `tools/call`) kết nối **Database MCP** (qua `MCPServer` nội bộ) và **GitHub MCP** (qua HTTP JSON-RPC ngoài hoặc Read-Only GitHub REST Adapter); áp dụng timeout `<= 15s`, Fail-Closed Read-Only mặc định (chặn tool ghi nếu thiếu `approved_write_tools`), và `wrap_untrusted_observation()` bọc `<observation untrusted="true">` chống Indirect Prompt Injection.
  - `backend/app/agent/orchestrator.py`: cài đặt `AgentOrchestrator` (ReAct / Tool-Calling Loop) giới hạn cứng `MAX_AGENT_STEPS <= 5`, gọi `QuotaManager.acquire()` / `reconcile_tokens()` / `charge_tokens()` ở **từng bước** để bảo vệ trần `30 RPM / 16K TPM`, và stream các sự kiện `agent_step`, `tool_call`, `tool_result`, `token`, `done`.
  - `backend/app/models/external_mcp_server.py`, `backend/alembic/versions/0013_add_external_mcp_servers.py` (`revision="0013_ext_mcp_servers"`), & `backend/app/services/external_mcp_service.py`: cho phép người dùng/doanh nghiệp **gắn & lưu đường link bất kỳ MCP Server ngoài** (GitHub MCP, Jira, Notion, API riêng) theo từng Tenant với PostgreSQL `FORCE ROW LEVEL SECURITY` và mã hóa `auth_token` bằng `AES-256-GCM + PBKDF2`.
  - `backend/app/api/v1/endpoints/agent.py` & `router.py`: mở đầy đủ endpoints:
    - `POST /GET /DELETE /api/v1/agent/mcp-servers`, `POST .../ping`, `POST /api/v1/agent/probe-url` (dán link MCP kiểm tra `initialize` + `tools/list` ngay trước khi gắn),
    - `POST /api/v1/agent/approve-write` (`write_approval_token` HMAC/JWT dùng một lần gắn `jti` + `args_sha256`),
    - `POST /api/v1/agent/query` & `POST /api/v1/agent/stream` (hỗ trợ gắn cả `mcp_servers` ad-hoc trong phiên lẫn `mcp_server_ids` đã lưu).
  - **Production Hardening cho `2.7.0`:**
    - *Async SSRF Guard (`SEC-008`):* `await validate_external_mcp_url()` dùng `loop.getaddrinfo` bất đồng bộ (timeout 3s, không block 1 async worker), chặn IP private/loopback/`169.254.169.254`, ép `https://` ở production và `follow_redirects=False`; chặn URL Path Traversal ở GitHub REST adapter.
    - *Giải phóng DB Pool (`v2.6.4` pattern) & Concurrency Gate:* `AgentOrchestrator.run_stream()` gọi `await db.close()` trên PostgreSQL trước khi vào vòng lặp gọi Cloud LLM/MCP ngoài (chỉ mở `AsyncSessionLocal()` ngắn khi gọi `database_mcp`), kèm `_MAX_INFLIGHT_AGENTS = 4` (`HTTP 429`).
    - *LLM Reliability & Budget:* Retry 4 lần Exponential Backoff (`429/502/503/504`) kèm hoàn token (`reconcile_tokens(..., 0)`) khi LLM fail, Native JSON Output (`responseMimeType: "application/json"`), parse `AgentToolCall` an toàn tránh crash SSE, rút gọn `tool_list` ngay từ bước 1 (`_compact_tool_schema`) và ở bước 2+, nối `ContextFilterPipeline` vào cả `MCPServer.search_knowledge_base` (`550 tok`) lẫn `ContextFilterPipeline.compress_plain_text` cho observation từ MCP ngoài (`450 tok` ở `fast`, `650 tok` ở `high`), và ngắt vòng lặp khi client SSE disconnect (`status="cancelled"`).
  - **Hợp nhất 1 luồng Chat + Agent với 2 mức `effort` (`fast` vs `high`):**
    - `POST /api/v1/chat/query` & `/stream`: hợp nhất với `effort="fast"` (1 bước RAG `1 RPM` giữ nguyên `SessionMemory`/BYTEA/`citations` khi chỉ tra nội bộ, hoặc tối đa `2` bước Agent nếu gắn link MCP ngoài) vs `effort="high"` (ReAct Agent Loop đa bước `<= 5` bước).
    - **Frontend (`frontend/src`):** Bổ sung tab **Link MCP Ngoài** trên `McpConnectorsPage.tsx` (dán link, kiểm tra tools live, lưu/ping/xóa) và hợp nhất `ChatPage.tsx` về một Trợ lý duy nhất với nút chọn **Fast (Ít vòng)** / **High (Nhiều vòng)** kèm thanh **Link MCP** gắn trực tiếp.
  - **Đồng bộ `load_tests/` & `phase3_ux_sim/`:**
    - `load_tests/`: `k6/common.js` hỗ trợ `CHAT_EFFORT` (`fast` | `high` | `mixed`), `sse_probe.py` hỗ trợ `--effort`, `idor_probe.py` kiểm tra thêm chặn SSRF (`/api/v1/agent/probe-url`) và `mcp_server_ids` chéo tenant (`404`).
    - `phase3_ux_sim/`: `llm_persona.py` & `agent_simulator.py` sinh và parse cả SSE RAG chuẩn (`fast`) lẫn Agent Loop (`high`: `agent_step`, `tool_result`, `done`), còn `mcp_test.py` kiểm thử thêm SSRF Guard & Agent Loop 6 trường.
  - `backend/tests/test_agent_loop_mcp.py`: bộ test kiểm tra 6 trường mỗi bước, gắn link MCP tùy ý, CRUD `external_mcp_servers`, Async SSRF Guard, GitHub Path Injection Guard, single-use `write_approval_token`, Prompt Injection, Bounded Loop, `QuotaManager` và disconnect cancellation.
  - Tài liệu kiến trúc đồng bộ phiên bản `2.2`: `AGENTS.md`, `SR.md`, `ANON.md`, `README.md`, `task/ROADMAP.md`, `task/sprint-11-agent-loop-mcp-client.md`.

---

## 2.6.4 — 2026-12-01

**Trạng thái:** đã code + 80 test backend PASS + 59/59 endpoint test PASS (`078a335`); **chờ build/push/deploy**.

### Chống nghẽn DB pool & backpressure 429 dưới tải saturation (40–60 VU)

- **Nguyên nhân phát hiện khi chạy `k6/saturation.js` lên VPS:** Ở mức `42–60` VU đồng thời, `/api/v1/search/hybrid` chưa có giới hạn concurrency nên toàn bộ 15 connection trong `QueuePool` (`pool_size=10, max_overflow=5`) bị giữ `IDLE IN TRANSACTION` trong lúc đợi Google Embedding API (`Retry`/backoff), khiến cả `/search/hybrid` (36 lỗi `5xx`) và `/auth/login` (`HTTP 500`) bị timeout `QueuePool`. Ngoài ra, khi Embedding API trả `429` sau retry, backend trước đây nâng cấp thành `502 Bad Gateway`.
- **Thay đổi kỹ thuật:**
  - `backend/app/api/v1/endpoints/search.py`: thêm gate `_MAX_INFLIGHT_SEARCHES = 8` cho worker duy nhất; vượt quá 8 truy vấn tìm kiếm đồng thời sẽ từ chối nhanh bằng **`HTTP 429 Too Many Requests`** (`Retry-After: 2`) thay vì xếp hàng gây cạn DB pool.
  - `backend/app/services/search_service.py`: trả kết nối PostgreSQL về pool (`await db.close()`) **trước** khi gọi `EmbeddingService.get_embedding(...)`, không giữ transaction DB qua network I/O.
  - `backend/app/services/embedding_service.py`: ghi nhận `last_status` và truyền tiếp **`HTTP 429`** (`Retry-After: 5`) khi upstream Embedding bị rate-limit sau 4 lần thử thay vì trả `502`.
  - `backend/app/core/database.py`: điều chỉnh `pool_size=12`, `max_overflow=6`, `pool_timeout=15` (tối đa 18 connection, vẫn an toàn dưới `postgres max_connections=20`).

---

## 2.6.3 — 2026-11-28

**Trạng thái:** đã push (`d6e0d75`, kèm loạt cập nhật CI/Actions đến `95ae3fb`); đã deploy & chạy thực tế qua GitHub Actions.

### Sửa timeout MCP Supabase Cloud & hoàn thiện tự động hóa Phase 3 / Load Test

- **Nâng timeout truy vấn DB ngoài (`ExternalDBService.QUERY_TIMEOUT_SEC`):** Tăng từ `5.0s` lên **`15.0s`** (`backend/app/services/external_db_service.py`) vì kết nối lạnh TLS + `asyncpg` từ GCP `e2-micro` sang Supabase Cloud mất thực tế `5.5–8s`, dẫn đến lỗi `Truy vấn DB ngoài vượt quá giới hạn 5.0s` ở bản trước.
- **Workflow & Tooling Phase 3 / k6 (`phase3-ux-sim.yml`, `load-tests.yml`):**
  - `phase3_ux_sim/requirements.txt`: bổ sung `sqlalchemy[asyncio]` và `greenlet` cho runner GitHub Actions; ưu tiên `GOOGLE_API_KEY_EVAL` tránh trùng key CI/CD; mặc định trỏ VPS production và bảng dự án cũ cho kiểm thử MCP.
  - Bật lịch tự động `phase3-ux-sim.yml` lúc **09:00, 11:00, 13:00, 15:00 (UTC+7), Thứ 2–Thứ 6** và `load-tests.yml` ngày **15 & 30 hằng tháng** (`saturation + spike + ingest`), giới hạn tự động trong cửa sổ **`2026-11-30` → `2027-01-30`**.
  - `load_tests/k6/common.js`: tự động refresh JWT trong `authHeaders` trước khi hết hạn 15 phút để tránh `401` khi soak chạy 25–30 phút.
  - `load_tests/seed_test_data.py` & `idor_probe.py`: thêm cờ `--from-supabase` tái sử dụng trực tiếp user từ bảng `ux_sim_users` nhưng vẫn giữ đủ schema `config.json` (`tenants.b.id`, `marker`, `file_name`), đồng thời ghi kết quả k6 có timestamp UTC / UTC+7 ra `$GITHUB_STEP_SUMMARY`.

---

## 2.6.2 — 2026-11-28

**Trạng thái:** đã push (`6720396`); thay thế tag `2.6.1` không migrate được.

### Sửa độ dài Revision ID Alembic (`VARCHAR(32)`)

- **Lỗi ở `2.6.1`:** PostgreSQL bảng `alembic_version.version_num` có kiểu `character varying(32)`, trong khi revision `0012_enable_rls_external_db_connectors` dài 38 ký tự nên container backend `2.6.1` bị lỗi khi migrate và script deploy tự rollback an toàn về `2.6.0`.
- **Khắc phục:** Đổi `revision` trong `backend/alembic/versions/0012_enable_rls_external_db_connectors.py` thành **`0012_rls_external_db`** (20 ký tự ≤ 32).

---

## 2.6.1 — 2026-11-28

**Trạng thái:** đã push (`0535480`); deploy thực tế gặp lỗi độ dài `version_num` và tự rollback về `2.6.0` trước khi vá ở `2.6.2`.

### Hardening RLS, Timeout DB ngoài & Giải phóng Connection SSE

- **Bật RLS cho `external_db_connectors`:** Tạo migration `0012` bật `ENABLE` + `FORCE ROW LEVEL SECURITY` và policy `tenant_isolation_policy` (đồng bộ với `chat_turns` và `chat_attachments`).
- **Bảo vệ worker khi gọi DB ngoài qua MCP:** Bọc `asyncio.wait_for(..., timeout=cls.QUERY_TIMEOUT_SEC)` trong `ExternalDBService.execute_readonly_query`, trả HTTP `504` nếu DB đối tác treo.
- **Giải phóng connection trong SSE Dashboard:** Gọi `await db.close()` sau mỗi tick trong `DashboardService.stream_realtime_analytics` để không giữ connection DB suốt vòng lặp SSE.
- **Triển khai & UX Sim:** Nâng cấp `phase3_ux_sim` xoay vòng 2 model Flash-Lite (`gemini-3.1-flash-lite`, `gemini-3.5-flash-lite`), hành vi ngẫu nhiên và giới hạn `≤ 20` LLM query/run; cập nhật `deploy/registry/deploy_vps.sh`.

---

## 2.6.0 — 2026-11-28

**Trạng thái:** đã code + 80 test backend PASS + frontend build PASS;
**chưa build/push/deploy** (production đang 2.4.0; 2.4.1/2.4.2/2.5.0/2.6.0 cùng chờ deploy).

### Session memory do chính LLM trả về trong cùng một call (~300 token)

- Bỏ cách nhồi raw Q/A của 3 lượt gần nhất làm mặc định; prompt yêu cầu model trả
  câu trả lời trước, rồi một khối `<session_memory>...</session_memory>` tóm tắt
  ≤ 250–300 token (thực thể, con số, ràng buộc, mục tiêu, điều đã trả lời).
- Backend tách khối memory khỏi câu trả lời:
  - non-stream: `PromptService.split_answer_and_memory`;
  - SSE: `SessionMemoryStreamFilter` giữ memory ở server, không phát ra UI,
    xử lý được thẻ bị chia qua nhiều token và thẻ mở nhưng không đóng.
- Memory lưu vào `chat_turns.session_memory` của chính lượt đó; lượt sau đọc bản mới nhất
  với đúng tenant/user/session. Rollback xoá lượt cuối nên memory tự quay về bản trước.
- Memory bắt đầu ngay từ lượt đầu tiên của session; không cần endpoint tạo session riêng.
- Nếu model/mock không trả khối memory, fallback extractive từ câu trả lời
  (`PromptService.build_fallback_memory`); session cũ chưa có memory dùng nén extractive
  3 lượt gần nhất (`CHAT_HISTORY_CONTEXT_TURNS`/`CHAT_HISTORY_CONTEXT_TOKENS`).
- Cấu hình mới `CHAT_SESSION_MEMORY_TOKENS` (mặc định 300).
- Đánh đổi: memory là output token của cùng call nên tăng ~200–300 output token/lượt
  và phụ thuộc model tuân thủ thẻ; filter + fallback bảo đảm không lộ memory ra UI.
  Không gọi thêm LLM như phương án tóm tắt riêng.

### Tài liệu đính kèm riêng trong chat (ephemeral, không vào FAISS)

- Migration `0011_add_chat_attachments`:
  - `chat_attachments` (owner + session + TTL), `chat_attachment_chunks`
    (nội dung + embedding float32 BYTEA);
  - RLS tenant trên cả hai bảng;
  - `chat_turns.has_attachment` và `chat_turns.session_memory`.
- `POST /api/v1/chat/attachments`, `GET /api/v1/chat/attachments`,
  `DELETE /api/v1/chat/attachments/{id}`:
  - chỉ owner + đúng session đọc được; admin tenant cũng không đọc qua API attachment;
  - tối đa 3 file/phiên, 10 file còn hạn/user, 120 chunk/file, 8 MB/file;
  - TTL mặc định 24h (tối đa 168h), kèm script prune;
  - tối đa 2 upload xử lý song song (`CHAT_ATTACHMENT_MAX_CONCURRENT_UPLOADS`);
    semaphore được acquire **trước khi đọc bytes** nên 10 người upload cùng lúc sẽ
    xếp hàng thay vì cùng giữ 8 MB/file trong RAM backend 350 MB.
- Không dùng mmap cho file chat: file gốc bị hủy sau parse, vector chỉ vài trăm
  chunk lưu BYTEA trong PostgreSQL; mmap không giảm peak parse/embed. FAISS mmap
  vẫn chỉ dành cho index tenant.
- Không ghi FAISS, không tạo file index theo user: chunk/embedding nằm trong PostgreSQL,
  chat tính cosine in-process trên đúng tập chunk của session (tối đa vài trăm vector).
  Nhờ vậy không làm bẩn index tenant, không tăng số file index, và không có chuyện
  top-K của người khác lấn át tài liệu private.
- Query embedding được tính một lần và dùng chung cho hybrid search + attachment search.
- Attachment context đi qua đúng `ContextFilterPipeline` 3 tầng với ngân sách riêng
  (`CHAT_ATTACHMENT_MAX_CONTEXT_TOKENS`, mặc định 300) trước khi vào prompt.
- Lượt chat dùng attachment được đánh dấu `has_attachment=true` và **luôn bị loại khỏi
  export RAGAS**, kể cả khi bật `--include-mock`.
- Record RAGAS có thêm `metadata.has_attachment` và `metadata.session_memory` để phân tích
  multi-turn; memory không nằm trong `retrieved_contexts` và bị che (`null`) nếu lượt private
  (phòng thủ nhiều lớp dù SQL đã lọc).
- Job dọn TTL: `scripts/prune_chat_attachments.py` (dry-run/batch/tenant), đã copy vào image.
- Đánh đổi: file không dùng lại ngoài phiên/TTL; nội dung câu trả lời vẫn có thể chứa
  thông tin private nên export bị loại, nhưng người có quyền DB/admin hệ thống vẫn là
  ranh giới tin cậy. Muốn thư viện cá nhân lâu dài phải chuyển sang mô hình `visibility`
  + ACL owner trong kho tri thức, không dùng bảng ephemeral này.

### UI

- Chat có nút đính kèm, chip file + số đoạn + hạn dùng, xoá file; danh sách được nạp lại
  sau reload theo session.
- Hiển thị **Nguồn đính kèm** trong câu trả lời; ghi rõ file chỉ thuộc phiên và tự hết hạn.

---

## 2.5.0 — 2026-11-28

**Trạng thái:** đã code + 66 test backend PASS + frontend build PASS;
**chưa build/push/deploy** (production đang 2.4.0; 2.4.1/2.4.2/2.5.0 cùng chờ deploy).

### Session memory, nạp lại hội thoại và rollback

- Thêm session memory ngắn vào prompt:
  - lấy tối đa `CHAT_HISTORY_CONTEXT_TURNS` lượt gần nhất (mặc định 3) của đúng
    tenant/user/session;
  - giới hạn `CHAT_HISTORY_CONTEXT_TOKENS` (mặc định 500) để không phình 16K TPM;
  - prompt ghi rõ `<conversation>` chỉ để hiểu câu hỏi nối tiếp, không phải chứng cứ.
- Frontend giữ `session_id` theo tenant/user trong localStorage:
  - gửi kèm mọi request chat;
  - reload trang tự gọi `/chat/history?session_id=...` và dựng lại các cặp user/assistant;
  - nút **Cuộc trò chuyện mới** tạo session mới, không trộn với hội thoại cũ.
- Thêm `POST /api/v1/chat/rollback`:
  - xoá lượt gần nhất của chính user trong session;
  - ghi telemetry `chat_rollback`;
  - lượt đã xoá cũng không còn trong session memory và file export RAGAS.
- Frontend thêm nút **Hoàn tác lượt cuối**; chỉ bật khi lượt cuối là câu trả lời đã hoàn tất.
- Không cần migration mới; dùng bảng `chat_turns` từ 2.4.0.
- Đánh đổi: rollback là hard-delete để đúng kỳ vọng “xoá khỏi lịch sử”; nếu cần audit
  đầy đủ về sau nên chuyển sang soft-delete.

---

## 2.4.2 — 2026-11-28

**Trạng thái:** đã code + 63 test backend PASS; **chưa build/push/deploy**
(production đang 2.4.0; 2.4.1 cũng chưa deploy).

### Chuyển backend LLM sang Gemini 3.5 Flash Lite

- Đổi mặc định `LLM_MODEL` thành `gemini-3.5-flash-lite` trong config backend,
  `.env.example` và hai compose file.
- Vẫn dùng **một model duy nhất**; chưa bật pool 3.5 → 3.1. Cơ chế retry
  Exponential Backoff với 429/503 và fallback mock của mode `hybrid` giữ nguyên.
- Không đổi embedding (`gemini-embedding-001`), context filter, quota tenant
  30 RPM / 16K TPM, prompt grounding và sanitizer 2.4.1.
- Cập nhật test dashboard/e2e sang model mới; 63/63 test PASS.
- **Lưu ý deploy:** `.env` trên VPS (và `backend/.env` local nếu có) đang ghi đè
  compose default. Phải sửa `LLM_MODEL` trong `.env` thành `gemini-3.5-flash-lite`
  trước khi recreate backend, nếu không container vẫn dùng Gemma cũ.
- Hạn mức RPM/TPM thực tế của Gemini 3.5 Flash Lite cần đối chiếu Google AI Studio;
  hệ thống vẫn tự áp trần tenant 30 RPM / 16K TPM.

---

## 2.4.1 — 2026-11-28

**Trạng thái:** đã code + test; **chưa build/push/deploy** (production đang 2.4.0).

### Sửa lỗi câu trả lời bị lặp hai lần

**Hiện tượng:** chat SSE trả cùng một câu trả lời hai lần, dính liền kiểu
`... [Trang 1]].Huỳnh Công Luyện...` (ảnh live sau 2.4.0).

**Nguyên nhân chính:** nếu stream Google/Gemma đứt kết nối *sau khi đã phát token*,
`LLMService` retry rồi fallback `generateContent` và phát lại toàn bộ câu trả lời.
Ngoài ra model có thể tự lặp nguyên câu, trong khi sanitizer cũ chỉ dedupe theo đoạn
cách nhau bằng dòng trống.

**Đã sửa:**
- `LLMService.stream_answer` theo dõi token đã phát trong từng attempt; nếu lỗi sau khi
  đã gửi thì dừng, không retry/fallback để tránh phát lặp.
- `PromptService.SYSTEM_PROMPT` cấm lặp cùng một câu/ý.
- `sanitize_answer` xoá câu trả lời bị lặp nguyên khối 2–3 lần và câu liền sau trùng
  câu trước, kể cả khi không có khoảng trắng sau dấu chấm.
- Thêm test mô phỏng stream đứt sau token đầu và mẫu câu bị lặp trong ảnh.

**Giới hạn:** stream vẫn không thể “thu hồi” token đã gửi; nếu model tự lặp ở giữa
một câu trả lời dài, chỉ phần non-streaming được dedupe triệt để.

---

## 2.4.0 — 2026-11-28

**Trạng thái:** đã code + 60 test backend PASS + frontend `tsc`/Vite build PASS;
migration `0010` render SQL offline OK; **chưa build/push/deploy** (production vẫn 2.3.3).

### 1. Lưu trace hội thoại để xuất RAGAS theo tháng

- Thêm bảng `chat_turns` (migration `0010_add_chat_turns`) lưu mỗi lượt hỏi-đáp:
  - `query`, `answer`, `session_id`, `tenant_id`, `user_id`
  - snapshot `contexts` (text + chunk ID + score), `citations`, `chunk_ids`, `llm_context`
  - `model_name`, `mode`, `latency_ms`, `ttfb_ms`, token vào/ra, compression savings
- Bật RLS theo `tenant_id`; thêm index cho tenant/user/session/created_at.
- Tích hợp cả hai đường chat:
  - `POST /api/v1/chat/query`
  - `POST /api/v1/chat/stream` (ghi sau khi stream xong, dùng session ngắn như telemetry)
- Thêm `GET /api/v1/chat/history` để đọc lại lượt của chính người dùng.
- Thêm `GET /api/v1/chat/export?month=YYYY-MM` trả JSONL cho tenant hiện tại,
  chỉ OWNER/ADMIN (hoặc superuser); response là attachment, `no-store`.
- Tenant Admin Console có ô chọn tháng + nút **Xuất JSONL**; không cần CLI.
  Frontend dùng `downloadFile` có Bearer token, nhận filename từ `Content-Disposition`.
- `session_id` có thể do client gửi lên; bỏ trống thì server tạo mới.
- Config mới:
  - `CHAT_HISTORY_ENABLED` (mặc định `true`)
  - `CHAT_HISTORY_RETENTION_DAYS` (mặc định `365`)
- Lỗi ghi trace được cô lập bằng savepoint, không làm hỏng câu trả lời chat.

### 2. Xuất dataset RAGAS — không tích hợp RAGAS vào hệ thống

- Thêm `scripts/export_ragas_dataset.py`: đọc `chat_turns` theo tháng (UTC), ghi **JSONL.GZ**.
- Mỗi dòng có `user_input`, `response`, `retrieved_contexts`, `reference` (null) và `metadata`
  (chunk IDs, citations, `llm_context`, số context, model, latency, token, feedback).
- Mặc định loại bỏ lượt `mock`/`retrieval_only` để RAGAS chỉ chấm câu trả lời thật;
  cờ `--include-mock` dành cho dữ liệu test.
- API và CLI đều nén gzip khi stream/ghi file (`.jsonl.gz`), giảm dung lượng tải về;
  frontend tự nhận filename từ `Content-Disposition`.
- Mỗi lần export qua API ghi telemetry `ragas_export` (tháng, include_mock, compression).
- Repo **không cài `ragas`**, không thêm evaluator/dependency vào backend image.
- Hướng dẫn chạy trên VPS và lưu ý dữ liệu nhạy cảm: `scripts/README_ragas_export.md`.
- `.gitignore` chặn `ragas_export/`, `ragas_*.jsonl` và `ragas_*.jsonl.gz`.

### 3. Sửa lỗi Gemma trả về reasoning/self-check (ảnh chat thực tế)

**Hiện tượng:** câu trả lời bắt đầu bằng `User Question`, `Context provided`, `Constraints`,
`Format?`, `Missing info check?` rồi mới đến đáp án, thậm chí lặp đáp án hai lần.

**Nguyên nhân:** Gemma trả thêm phần reasoning/self-check nhưng không gắn cờ `thought: true`,
nên bộ lọc part `thought` hiện có không loại được.

**Đã sửa:**
- Siết `PromptService.SYSTEM_PROMPT`: chỉ xuất đáp án cuối, cấm lặp câu hỏi/context/constraints/quá trình suy luận.
- Siết prompt người dùng: “Trả lời trực tiếp (không lặp lại hướng dẫn)…”.
- Thêm `PromptService.sanitize_answer` cho non-streaming:
  - cắt block reasoning ở đầu theo các nhãn + self-check;
  - lấy phần sau `Answer:`/`Trả lời:` nếu có;
  - xoá đoạn trả lời bị lặp y hệt.
- Thêm `ReasoningStreamSanitizer` cho SSE: giữ buffer ngắn để phát hiện block reasoning trước khi phát token, tránh leak ra người dùng.
- Giữ nguyên bộ lọc `thought: true` cũ như lớp bảo vệ thứ nhất.
- Thêm test `backend/tests/test_prompt_sanitizer.py` dùng chính mẫu lỗi trong ảnh.

**Giới hạn:** chưa gọi Gemma live để xác nhận sau sửa (cần API key/live test có chủ đích);
sanitizer xử lý mẫu reasoning đã biết, không thể bảo đảm mọi biến thể văn bản của model.

### 4. Vận hành prune & giới hạn retention 1 năm

- Thêm `scripts/prune_chat_history.py`: xoá `chat_turns` cũ theo batch 2000 dòng,
  hỗ trợ `--dry-run`, `--tenant-id`, `--batch-size`, DSN từ `POSTGRES_*`.
- Retention tối đa **365 ngày** (demo Vuser/Phase 3): `CHAT_HISTORY_RETENTION_DAYS`
  bị chặn `le=365`; script cũng từ chối giá trị lớn hơn.
- Dockerfile copy sẵn `export_ragas_dataset.py` và `prune_chat_history.py` vào
  `/app/scripts/` để chạy bằng `docker exec`, không cần `docker cp`.
- Prune chạy trên PostgreSQL local cùng VPS: **không tốn egress GCP** đáng kể;
  chỉ tải file export/backup ra ngoài mới tính băng thông.
- Chưa bật cron tự động trên VPS; lệnh cron mẫu nằm trong `scripts/README_ragas_export.md`.

---

## 2.3.3 — 2026-11-27

- Thêm workflow GitHub Actions **Build, Push & Deploy**:
  - build/push `ekp-backend` + `ekp-nginx` lên Docker Hub;
  - deploy VPS qua SSH, cập nhật `IMAGE_TAG`, health gate + rollback;
  - chặn tag `latest`, tag không khớp `APP_VERSION`, tag đã tồn tại.
- Sửa lỗi `PUBLIC_HEALTH_URL` gõ thiếu ký tự `/health`: GitHub runner nhận HTML SPA 200.
  Workflow giờ trim URL, bắt buộc `https://`, fail-fast nếu response là HTML.
- Xác minh live: CI xanh (54 test + frontend build), deploy `2.3.3` xanh trong 20 s,
  `/health` công khai trả `"version":"2.3.3"`.
- Cập nhật `CI-CD/README.md`, `CI-CD/learn.md` và runbook registry.

---

## 2.3.2 — 2026-11-27

- Tối ưu hiệu năng backend:
  - dùng chung HTTP client + LRU cache;
  - FTS PostgreSQL (worst ~236 ms, selective ~0.2 ms);
  - FAISS IVF-PQ khi vượt ngưỡng vector;
  - song song hóa search/embedding.
- Bổ sung composite index cho các truy vấn nóng.
- Hồi quy pytest + endpoint test trước khi phát hành.

---

## Các mốc trước 2.3.2

- Phase 1 (Sprint 1–8): multi-tenant RLS, JWT rotation, ingestion zero-storage,
  FAISS mmap + hybrid RRF, MCP server, context filtering, SSE, Docker/e2-micro.
- Phase 2 (F1–F4): frontend 3 tầng, Knowledge Hub, RAG chat SSE, dashboards realtime,
  Nginx/Docker/Playwright E2E.
- Phase 3 (Sprint 9): tool `phase3_ux_sim`, workflow thủ công, chạy live đầu tiên,
  MCP zero-knowledge PASS vào DB dự án cũ; telemetry Supabase/k6/soak còn pending.

Chi tiết tiến độ từng sprint: `task/ROADMAP.md` và các file `task/sprint-*.md`.

---

## Ghi chú dữ liệu chat trace (2.4.0)

- Mỗi lượt lưu `contexts` + `llm_context`, ước tính 10–20 KB/lượt. Với ngân sách
  ~300 lượt chat/ngày, khoảng 3–6 MB/ngày; retention 365 ngày cần dự trù ~1–2 GB.
- Bảng có RLS theo tenant; API history chỉ trả lượt của chính user.
- Có thể tắt hoàn toàn bằng `CHAT_HISTORY_ENABLED=false` nếu không muốn lưu nội dung.
- File export RAGAS chứa nội dung thật: không commit; `.gitignore` đã chặn `ragas_export/`,
  `ragas_*.jsonl` và `ragas_*.jsonl.gz`.
- Prune dùng `scripts/prune_chat_history.py` (mặc định/tối đa 365 ngày); chưa bật cron tự động,
  chạy thủ công sau khi đã export tháng cũ.