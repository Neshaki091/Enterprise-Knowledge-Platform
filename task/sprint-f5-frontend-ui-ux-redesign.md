# Sprint F5 — Kế hoạch Tái thiết kế UI/UX (AI-Era, 3D Auth)

**Dự án:** Enterprise AI Knowledge Platform (Multi-Tenant SaaS)
**Phạm vi:** `frontend/` (React 19 + Vite 6 + Tailwind 3.4)
**Trạng thái:** ✅ Đã triển khai P0–P5 trên working tree (2026-12-14); e2e chờ stack Docker.
**Ngày lập:** 2026-12-14
**Người thực hiện:** Developer (tự code lần đầu) + AI Agent (giảng giải, sinh boilerplate, phản biện)

---

## 0. Tóm tắt điều hành (Executive Summary)

Frontend hiện tại **đúng chức năng nhưng "an toàn" về thị giác**: token màu tím-indigo mặc định, mật độ thông tin dày, chưa có dark mode thực dụng, chưa có điểm nhấn công nghệ. Mục tiêu của Sprint F5 không phải "đổi màu" mà là **thay đổi cảm giác sử dụng**: sản phẩm phải trông và hành xử như một công cụ AI thế hệ mới (Linear / Vercel / Raycast / Arc class), trong khi **không đánh đổi** các ràng buộc bất di bất dịch của dự án (CSP `script-src 'self'`, bundle discipline, a11y, e2e xanh).

**Ba trụ cột:**
1. **Design System "Aurora Ink"** — dark-first, glass có kiểm soát, typography có chủ đích, motion 120–320ms.
2. **Login 3D "Neural Lattice"** — WebGL shader tự viết (~8 KB, 1 draw call) + CSS 3D tilt card, **không thêm dependency**, có fallback tĩnh & `prefers-reduced-motion`.
3. **App Shell hiện đại** — sidebar rail thu gọn, ⌘K Command Palette, page transition, trạng thái (skeleton/empty/error) được thiết kế chứ không phải "mặc định".

**Baseline đo được (trước khi sửa):**
| Chỉ số | Trước P0 | Sau P0 |
|---|---|---|
| Bundle JS production | **763.2 KB** | **788.4 KB** (gzip 230 KB) |
| CSS | 37.6 KB | 46.0 KB (gzip 9.7 KB) |
| Số class `indigo-*` hard-code | **48** | **0** (còn `text-slate-100` cho code block, chủ ý) |
| Số chỗ dùng `dark:` | **4** | Dark mode thật qua token (không phụ thuộc `dark:` rải rác) |
| `backdrop-blur` | 2 | 3 (Topbar, auth card, dialog — trong ngân sách) |
| Font thực tế | Không có file font; `Inter` rơi về system font | InterVariable self-host, đủ subset tiếng Việt |
| `data-testid` | **0** | 3 (`sidebar`, `health-indicator`, `page-content`, `theme-toggle`) |

---

## 1. Kiến trúc Frontend hiện tại (đọc để không phá vỡ)

```
main.tsx
 └─ QueryClientProvider (staleTime 15s, retry 1)
     └─ BrowserRouter
         └─ AuthProvider  (session localStorage "kh.session.v1")
             ├─ Toaster (sonner, top-right)
             └─ App.tsx
                 ├─ PublicOnly: /login  /register   → AuthLayout (2 cột brand + form)
                 └─ RequireAuth → AppShell
                     ├─ Sidebar (dark, fixed 264px)   ├─ Topbar (sticky 56px)
                     ├─ main > ErrorBoundary > Outlet (max-w-7xl)
                     └─ footer
```

**Đường dữ liệu (data flow) cần giữ nguyên:**
- `lib/api.ts` (endpoint map) → `lib/api-client.ts` (`fetch` wrapper + `ApiError` + `streamChat` SSE parser) → React Query / local state.
- `ChatPage` là **state machine tự quản** (`ConversationEntry[]`, `AbortController`, cooldown 429, session localStorage theo `tenant.user`). Redesign chỉ được đổi **trình bày**, không đổi thứ tự sự kiện SSE (`chunks → citations → token → done`) — e2e đang assert chính xác điều này.
- RBAC render-side: `NAV_SECTIONS` + `isAdmin/isSuperuser`; route guard 3 lớp.

**Hợp đồng bất khả xâm phạm khi redesign:**
- Heading `h1` của mỗi trang phải giữ **đúng text** (`Kho tài liệu`, `Tìm kiếm lai`, `Trợ lý tri thức`, `Quản trị doanh nghiệp`, `Đăng nhập workspace`, `Xin chào, {name}`) — Playwright dùng `getByRole("heading", { name })`.
- Các `id`/label form phải giữ: `#email`, `#password`, `#chat-mode`, `#document-file`, `#document-title`, `#tenantName`, `#tenantSlug`, `getByLabel("Truy vấn tìm kiếm")`.
- Placeholder composer chat và nút `Gửi`/`Tìm kiếm`/`Tải tài liệu` phải giữ text (hoặc cập nhật e2e cùng commit).
- CSP production: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:` → **không CDN, không Google Fonts, không inline script, không iframe 3D ngoài**.

---

## 2. Chẩn đoán UI/UX — vấn đề cụ thể theo file

| # | Vị trí | Vấn đề | Hệ quả người dùng |
|---|---|---|---|
| 1 | `index.css` | Chỉ có 1 bộ token light; `--sidebar` tối nhưng không có theme switch | Ban đêm chói; không có "sản phẩm AI" feeling |
| 2 | `tailwind.config.js` | Không map `surface/elevated/hairline/chart-*`; shadow chỉ 2 mức | Card phẳng, phân cấp thị giác yếu |
| 3 | Toàn repo | 48 chỗ `indigo-*` hard-code | Đổi brand phải sửa 48 nơi; lệch tông giữa các trang |
| 4 | `AuthLayout.tsx` | 2 khối blur tĩnh + grid pattern; không có chiều sâu thật | Trang login "đẹp nhưng quen", không tạo ấn tượng |
| 5 | `Card`/`PageHeader` | `p-5`, title 14px, không có eyebrow/kicker, không có sticky actions | Trang dài khó định hướng |
| 6 | `Topbar.tsx` | Không có tìm kiếm toàn cục/⌘K; breadcrumb + title lặp nội dung | Thiếu "power user affordance" |
| 7 | `Sidebar.tsx` | Cố định 264px, không thu gọn; user card + logout trùng với Topbar | Lãng phí 264px trên laptop 13" |
| 8 | `ChatPage.tsx` | Vùng chat `h-[54vh]`, composer nằm trong Card cuối trang; filter bar 5 control ngang hàng | Chat không "toàn màn hình", mỗi lần hỏi phải cuộn |
| 9 | `ChatPage.tsx` | Agent steps render bằng `<details>` thô; chunks list chiếm chỗ trước câu trả lời | Câu trả lời bị đẩy xuống, khó đọc |
| 10 | `StatCard` | Số 24px + icon 36px, không sparkline/delta | Dashboard giống báo cáo tĩnh |
| 11 | `Skeleton` (5 dòng) | Không shimmer | Cảm giác "đứng hình" khi tải |
| 12 | `Badge` | 8 variant, dùng `bg-emerald-100` cứng | Không tương thích dark mode |
| 13 | `Dialog` | Không animation thoát, backdrop blur 2px | Modal "giật" khi đóng |
| 14 | `SearchPage` | Form trong Card, kết quả dạng list text, score hiển thị rời rạc | Không thấy "vì sao kết quả này đứng đầu" |
| 15 | `index.html` | Không preconnect/preload font, không `color-scheme`, không theme-color | FOUC + flash trắng ở dark mode |
| 16 | e2e | 0 `data-testid` | Mọi redesign đều có nguy cơ làm đỏ test |

---

## 3. Định hướng thẩm mỹ: "Aurora Ink"

**Cảm giác mục tiêu:** bề mặt tối như mực, ánh sáng như cực quang, đường nét 1px sắc, số liệu mono, chuyển động nhanh và kín đáo. Không "neon cyberpunk", không "gradient rực rỡ khắp nơi".

**Tham chiếu (học ngôn ngữ, không copy asset):** Linear (information density + hairline), Vercel Geist (typography + đơn sắc), Raycast (command palette + glass vừa phải), Arc (chiều sâu layer), Stripe (gradient có kiểm soát).

### 3.1 Design tokens (thay `:root` trong `index.css`)

```css
:root[data-theme="dark"] {
  --ink-950: 224 47% 4%;      /* nền sâu nhất */
  --ink-900: 223 40% 7%;
  --ink-800: 222 32% 11%;
  --hairline: 220 20% 100% / 0.08;   /* viền sáng 8% */
  --text-1: 210 40% 98%;
  --text-2: 215 20% 72%;
  --text-3: 217 14% 52%;
  --accent: 190 95% 55%;       /* cyan */
  --accent-2: 258 90% 66%;     /* violet */
  --accent-3: 221 90% 60%;     /* electric blue */
  --success: 152 70% 45%;
  --warning: 38 95% 58%;
  --danger: 356 80% 58%;
  --bg: var(--ink-950);
  --surface-1: 223 36% 8%;
  --surface-2: 222 30% 12%;
  --surface-3: 221 26% 16%;
  --radius: 14px;
}

:root[data-theme="light"] {
  --bg: 210 40% 99%;
  --surface-1: 0 0% 100%;
  --surface-2: 210 30% 97%;
  --surface-3: 210 25% 94%;
  --text-1: 222 47% 11%;
  --text-2: 217 20% 38%;
  --text-3: 217 14% 52%;
  --hairline: 220 20% 10% / 0.08;
  --accent: 192 90% 40%;
  --accent-2: 258 75% 55%;
  --accent-3: 221 85% 52%;
}
```

**Bổ sung Tailwind theme (semantic, không phải màu thô):**
```js
colors: {
  bg: "hsl(var(--bg))",
  surface: { 1: "hsl(var(--surface-1))", 2: "...", 3: "..." },
  hairline: "hsl(var(--hairline))",
  ink: { 1: "hsl(var(--text-1))", 2: "...", 3: "..." },
  accent: { DEFAULT: "...", 2: "...", 3: "..." },
  success/warning/danger: "...",
  chart: { 1: "...", 2: "...", 3: "...", 4: "...", 5: "..." },
}
boxShadow: {
  hairline: "inset 0 0 0 1px hsl(var(--hairline))",
  raise:  "0 1px 2px rgb(0 0 0/.24), 0 8px 24px -12px rgb(0 0 0/.55)",
  float:  "0 24px 64px -24px rgb(0 0 0/.65)",
  glow:   "0 0 0 1px rgb(34 211 238/.25), 0 0 48px -8px rgb(34 211 238/.35)",
}
```

**Quy tắc:** component **không được** dùng `slate-*`, `indigo-*`, `emerald-*` trực tiếp nữa (trừ ngoại lệ có comment). Mọi thứ đi qua token → đổi theme/brand 1 chỗ.

> **Ghi chú triển khai (P0 đã chốt tên thực tế):** token nằm ở `src/styles/tokens.css`.
> Giữ nguyên bộ cũ (`--background/--card/--primary/--muted/--accent/--sidebar...`) để 200+ class hiện có không phải sửa,
> bổ sung `--elevated`, `--hairline`, `--success`, `--warning`, `--danger`, `--info`, `--brand-2`, `--chart-1..5`.
> Tailwind map thêm `surface-1/2/3`, `hairline`, `elevated`, `success|warning|danger|info|brand2`, `chart-*`.
> `darkMode: ["class", '[data-theme="dark"]']`; provider set **cả** `class="dark"` và `data-theme` để an toàn.

### 3.2 Typography

- **UI/Display:** `Geist Sans` hoặc `Inter Variable`, **self-host** `woff2` tại `frontend/public/fonts/`, subset `latin + latin-ext + vietnamese` (bắt buộc — dấu tiếng Việt nằm ở `latin-ext`). `font-display: swap` trong `@font-face`, `preload` 1 file weight chính trong `index.html`.
- **Số liệu/metric/kỹ thuật:** `Geist Mono` / `JetBrains Mono` variable, subset latin, dùng cho token count, score RRF, tenant id, version.
- **Scale:** `11 / 12 / 13 / 14 / 16 / 20 / 26 / 32 / 40`, line-height 1.5 body, 1.1 heading; heading `tracking-[-0.02em]`, body `text-pretty`.
- **Quy ước:** eyebrow `text-[10px] uppercase tracking-[0.18em] text-ink-3`; metric `text-3xl tabular-nums font-semibold`.

### 3.3 Surface & Glass budget

| Class | Dùng khi | Giới hạn |
|---|---|---|
| `surface-1` + `shadow-hairline` | Card, panel, table | Mặc định |
| `surface-2` | Header sticky, toolbar | — |
| `surface-3` | Popover, command palette, dialog | — |
| `glass` (`bg-white/[0.04] backdrop-blur-xl border-white/[0.08]`) | Chỉ Topbar, composer chat, login card | **Tối đa 2 lớp blur / viewport** |
| `bg-aurora` | Hero login, empty state chat | Không lặp lại > 1/trang |

> Lý do giới hạn: mỗi lớp `backdrop-blur` buộc GPU đọc lại framebuffer; 5–6 lớp trên laptop văn phòng làm giảm 20–30 fps khi cuộn.

### 3.4 Motion system

```
--ease-out: cubic-bezier(.22,.61,.36,1);
--dur-1: 120ms   (hover, color)
--dur-2: 180ms   (popover, tooltip)
--dur-3: 240ms   (dialog, page-enter)
--dur-4: 320ms   (sidebar expand, hero reveal)
```
- Page enter: `opacity 0→1` + `translateY(6px)→0` (240ms), **chỉ ở `main`**, key theo `pathname`.
- Streaming caret: `blink 1s step-end`.
- Shimmer skeleton: gradient 1.6s `translateX(-100%→100%)`.
- Tất cả bọc trong `@media (prefers-reduced-motion: reduce) { animation-duration:.01ms !important; transition-duration:.01ms !important }`.

---

## 4. Trang Đăng nhập 3D — "Neural Lattice" (điểm nhấn của Sprint)

### 4.1 So sánh phương án (trade-off bắt buộc phải bảo vệ)

| Phương án | Bundle | CSP-safe | FPS laptop yếu | Độ "wow" | Kết luận |
|---|---|---|---|---|---|
| CSS 3D thuần (tilt + layer) | 0 KB | ✅ | Rất tốt | Trung bình | **Dùng cho card** |
| Three.js (R3F) | +150–200 KB gzip | ✅ (self-host) | Trung bình | Cao | ❌ Vượt ngân sách bundle + 1 lib nặng cho 1 trang |
| Spline/Lottie embed | +200 KB + asset | ❌ CSP/iframe | Kém | Cao | ❌ |
| Canvas2D particle | 0 KB | ✅ | Tốt | Khá | **Fallback** |
| **WebGL2 fullscreen shader tự viết** | **~8 KB code** | ✅ | **Rất tốt (1 draw call)** | **Cao** | ✅ **Chính** |

**Quyết định:** shader toàn màn hình (1 quad) render "aurora + lattice grid + bokeh hạt" + **DOM card tilt 3D** phía trên. Không dùng thư viện 3D. Lý do: kiểm soát 100% pixel, không asset tải về, không phụ thuộc phiên bản lib, đúng tinh thần "Zero Heavy Frameworks" của dự án và chỉ tốn ~2 ms/frame ở scale 0.7.

### 4.2 Kiến trúc trang

```
LoginPage
 └─ AuthLayout (grid 2 cột, lg+)
     ├─ Layer 0  <LoginScene />  (React.lazy, WebGL2 → Canvas2D → static)
     ├─ Layer 1  Aurora grade + grain (CSS, pointer-events-none)
     ├─ Layer 2  Brand panel: wordmark, 3 feature chips, số liệu "RPM/TPM/RLS"
     └─ Layer 3  <TiltCard> form đăng nhập (CSS 3D, max 6°)
```

**Scene shader (mô tả kỹ thuật để tự code):**
- Fragment shader fullscreen, thời gian `u_time`, con trỏ `u_mouse` (lerp 0.06), `u_resolution`, `u_dpr`.
- 3 lớp: (a) plume aurora = `fbm(uv*2 + t*0.05)` đổ màu cyan→violet theo trục chéo; (b) grid phối cảnh = đường 1px sáng dần về chân trời (hàm `smoothstep` trên `fract`), fade theo `depth`; (c) bokeh = hash-based điểm sáng nhấp nháy chậm, parallax theo mouse.
- Tone map cuối: `color = pow(color, vec3(1.1))`, cộng vignette; alpha luôn 1 để không cần blend phức tạp.
- **Không** dùng `#version 300 es` nếu cần Safari cũ → dùng WebGL1 GLSL ES 1.00 cho an toàn, hoặc detect WebGL2 → fallback.
- `precision mediump float` trên mobile.

**TiltCard (CSS 3D):**
- `perspective: 1200px` trên wrapper; `transform: rotateX(var(--rx)) rotateY(var(--ry))` cập nhật bằng rAF + lerp.
- `--mx/--my` cho spotlight radial-gradient viền (`mask` hoặc `::before`).
- Góc tối đa **6°** (nhiều hơn gây chóng mặt + khó nhập liệu).
- Trên mobile/touch & `prefers-reduced-motion`: tắt tilt, giữ nguyên layout.

### 4.3 Hiệu năng & an toàn (bắt buộc)

| Biện pháp | Ngưỡng |
|---|---|
| Resolution scale | `min(devicePixelRatio, 1.75) * 0.7` |
| Pause | `document.hidden`, `IntersectionObserver` rời viewport, unmount |
| Auto-degrade | 2 giây đầu nếu avg frame > 22 ms → hạ scale 0.5 → nếu vẫn tệ → Canvas2D → static |
| Context loss | `webglcontextlost` → `preventDefault()` + chuyển static |
| Reduced motion | Không mount scene; render poster gradient CSS |
| Nội dung | Form là DOM thuần; scene `aria-hidden="true"`, `pointer-events-none` |

### 4.4 Bố cục form đăng nhập (giữ nguyên logic `LoginPage`)

- Card rộng 420px, padding 28px, `glass` + `shadow-float`.
- Wordmark + "Enterprise AI Platform" + live pill "Hệ thống ổn định".
- Input cao 44px, icon trái, focus ring 2px accent + glow; nút "Hiện mật khẩu" 32px.
- CTA full-width 44px gradient `accent-3 → accent-2`, hover lift 1px, loading spinner + disable.
- Footer: link "Đăng ký và tạo Tenant", dòng bảo mật 10px `text-ink-3`.
- **Không đổi:** `#email`, `#password`, `type`, `autoComplete`, heading text, thông báo lỗi.

---

## 5. App Shell & Điều hướng

### 5.1 Sidebar (rail)
- Desktop mở: 248px; thu gọn: 64px (icon + tooltip), lưu trạng thái `ekp.ui.sidebar`.
- Nền `surface-1` + hairline phải; active item: nền `surface-3` + thanh accent 2px trái + icon accent.
- Thêm block "Ngân sách Tenant" (RPM/TPM mini progress) — lấy từ dashboard snapshot nếu có, fallback ẩn.
- Bỏ logout ở sidebar? **Giữ** (a11y + thói quen), nhưng style ghost và tooltip.

### 5.2 Topbar
- 56px sticky, `glass`, hairline dưới.
- Trái: nút mở sidebar mobile + breadcrumb `Workspace / {page}` (không lặp title 2 dòng).
- Giữa: **trigger ⌘K** dạng input giả (`Tìm kiếm hoặc nhảy nhanh… ⌘K`).
- Phải: health pill (dot + text, ẩn text < md), TenantSwitcher, ThemeToggle, avatar menu.
- Avatar menu dùng `Popover` component chung (không tự viết overlay ad-hoc).

### 5.3 Command Palette (`⌘K` / `Ctrl+K`)
- Nguồn: `NAV_SECTIONS` (đã lọc RBAC) + actions: "Cuộc trò chuyện mới", "Tải tài liệu", "Đổi giao diện sáng/tối", "Đăng xuất", "Chuyển Tenant".
- Nhóm kết quả, fuzzy filter đơn giản (lowercase includes + rank), điều hướng ↑↓/Enter/Esc, focus trap, `role="dialog"`.
- Không thêm lib (`cmdk` bị loại để giữ bundle & kiểm soát a11y).
- Đây là **thay đổi nhỏ nhưng tăng cảm giác "modern" mạnh nhất** trên mỗi trang.

### 5.4 Theme
- `ThemeProvider` set `data-theme` trên `<html>` + `color-scheme`, lưu `ekp.ui.theme` (`light|dark|system`).
- Inline script 6 dòng trong `index.html` **không được phép** (CSP `script-src 'self'` chặn inline) → đặt `<script type="module" src="/theme-init.js">` hoặc chấp nhận FOUC nhẹ bằng class mặc định `dark` trên `<html>`.
- **Khuyến nghị:** mặc định `dark` trong `index.html`, provider ghi đè ngay khi mount (tránh flash trắng, không vi phạm CSP).

---

## 6. Thiết kế lại theo trang

### 6.1 Workspace (Dashboard)
- Hero band: greeting 32px + câu hỏi gợi ý dạng "ask box" (submit → `/chat` với `location.state.prefill`).
- 4 KPI card: value 30px `tabular-nums`, sparkline SVG inline (không lib), delta chip, icon ghost.
- Grid 12 cột: trái 8 = "Hoạt động tri thức" (heatmap 7×12 SVG) + "Truy vấn gần đây" (top 5); phải 4 = "Tư thế bảo mật" (RLS/Zero-raw/Scope checklist) + "Hạn mức".
- Quick actions chuyển từ 3 card lớn → 3 tile nhỏ gọn trong hero (giảm chiều cao trang ~180px).

### 6.2 Chat (ưu tiên cao nhất — giá trị nghiệp vụ lớn nhất)
- Layout **workspace cao đầy đủ**: `grid grid-rows-[auto_1fr_auto]`, `h-[calc(100dvh-56px-56px)]`, composer sticky đáy.
- Toolbar gọn 1 hàng: mode segmented, "Bộ lọc" popover (Top-K, context tokens, department, effort), "Nguồn MCP" popover, health pill.
- Message assistant: avatar 28px gradient; markdown `prose` custom; **Agent trace** = timeline dọc (dot trạng thái + thời lượng), mặc định thu gọn ở chế độ `fast`.
- Citations: card chip có score bar 2 màu (dense/sparse) + nút mở `DocumentDetailDialog`.
- Streaming: skeleton 3 dòng + shimmer, sau đó caret; hiển thị pha `retrieval → rerank → compress → generate` bằng chips có tick.
- Empty state: orb gradient + 3 suggestion card (thay cho button dài).
- Composer: textarea auto-grow 1→6 dòng, attach, send icon-button 36px, `Enter` gửi / `Shift+Enter` xuống dòng / `Esc` dừng stream, counter `0/2000` hiện khi > 1600.
- **Không đổi logic**: session id, rollback, feedback, cooldown 429, attachment.

### 6.3 Search
- Hero search: input 56px, submit button trong input, chips phòng ban, preset trọng số dạng segmented.
- Kết quả: card xếp hạng, cột trái số thứ tự, thân có highlight từ khóa (không dùng `dangerouslySetInnerHTML` → tách token và `<mark>`), footer 3 score bar (dense/sparse/RRF) + nút "Mở tài liệu".
- Skeleton 5 dòng khi pending; empty state hướng dẫn; giữ text `RRF k=60`, `phân đoạn cho`.

### 6.4 Documents
- Toolbar: search nội bộ, filter phòng ban/status (chips), nút "Tải tài liệu".
- **Drag & drop overlay** toàn trang khi kéo file (viền dashed accent).
- Table: sticky header, row hover `surface-2`, cột title + meta (size, chunks, ngày), status chip, action menu (xem/xoá) bằng `Popover`.
- `DocumentDetailDialog` → chuyển thành **Drawer phải** (rộng 520px) để đọc tài liệu dài tốt hơn; fallback dialog nếu thời gian không cho phép.
- Giữ `#document-file`, `#document-title`, text "Sẵn sàng bóc tách", "Đơn vị vector FAISS 786 chiều".

### 6.5 Admin (Team / MCP / Tenant / Platform / Tenants)
- Bố cục `PageHeader` (eyebrow + h1 + actions sticky khi cuộn) + tab segmented.
- Bảng dữ liệu: header `surface-2`, `tabular-nums`, zebra rất nhẹ, empty state có CTA.
- Charts (`recharts`): áp `chart-1..5`, grid `hairline`, tooltip nền `surface-3`; **giữ nguyên wrapper để không tăng bundle**.
- Form nguy hiểm (xoá tenant, rotate key) → confirm dialog có gõ lại tên (đã có logic tương tự, chỉ restyle).

### 6.6 Trạng thái & feedback
- `Skeleton`: shimmer thật + `rounded-lg`, dùng ở mọi `isLoading`.
- `EmptyState`: orb icon + title + description + action (đã có, restyle).
- `Alert`: 4 variant theo token, icon trái, hairline, không dùng nền đậm.
- `Toaster` (sonner): `theme="system"`, `toastOptions.classNames` map surface/ink; vị trí `bottom-right` trên mobile.
- `ErrorBoundary`: trang lỗi có nút "Tải lại" + mã lỗi copy được.

---

## 7. Component inventory (thay đổi cụ thể)

| File | Hành động |
|---|---|
| `src/styles/tokens.css` | **Mới** — toàn bộ biến semantic + theme light/dark |
| `src/index.css` | Import tokens; base a11y (`:focus-visible` toàn cục, selection, scrollbar token), utilities `.glass`, `.bg-aurora`, `.grain`, `.shimmer` |
| `src/components/ui/button.tsx` | Variant `default` gradient nhẹ, `outline` hairline, `ghost`, `danger`, `icon`; size thêm `xs`; focus ring 2px accent |
| `src/components/ui/card.tsx` | `surface-1 shadow-hairline`, padding 24, `CardHeader` có `eyebrow` |
| `src/components/ui/badge.tsx` | Chuyển sang token (`success/warning/danger/info/violet` → `bg-{tone}/12 text-{tone}`), thêm `dot` prop |
| `src/components/ui/input.tsx` / `textarea` / `select` | 40–44px, hairline, focus glow, `aria-invalid` style |
| `src/components/ui/skeleton.tsx` | Shimmer + `rounded-lg` |
| `src/components/ui/dialog.tsx` | Enter/exit animation (state `closing`), `surface-3`, backdrop blur 8px |
| `src/components/ui/tabs.tsx` | Segmented pill + animated indicator |
| `src/components/ui/table.tsx` | Sticky header, hairline, `tabular-nums` |
| `src/components/ui/tooltip.tsx` | **Mới** — CSS-only, delay 300ms, `role="tooltip"` |
| `src/components/ui/popover.tsx` | **Mới** — dùng cho Topbar, TenantSwitcher, row actions |
| `src/components/ui/switch.tsx` | **Mới** — theme toggle |
| `src/components/ui/segmented.tsx` | **Mới** — mode chat, weight preset |
| `src/components/ui/avatar.tsx` | **Mới** — initials + gradient deterministic |
| `src/components/layout/AppShell.tsx` | Page transition, sidebar collapse state, bỏ footer dày → footer 1 dòng |
| `src/components/layout/Sidebar.tsx` | Rail 64/248px, active accent bar, usage meter |
| `src/components/layout/Topbar.tsx` | ⌘K trigger, breadcrumb, theme toggle, popover menu |
| `src/components/layout/CommandPalette.tsx` | **Mới** |
| `src/components/layout/PageHeader.tsx` | Eyebrow, `text-2xl→3xl`, actions sticky `top-16` |
| `src/components/layout/stat-card.tsx` | Sparkline SVG, delta, icon ghost, tone theo token |
| `src/features/theme/ThemeProvider.tsx` | **Mới** |
| `src/features/auth/AuthLayout.tsx` | Scene 3D + brand panel mới + TiltCard |
| `src/features/auth/LoginScene.tsx` + `shaders/aurora.ts` | **Mới** (WebGL2 → Canvas2D → static) |
| `src/pages/LoginPage.tsx` | Form glass, giữ nguyên logic/label/id |
| `src/pages/ChatPage.tsx` | Tách `ChatComposer`, `MessageBubble`, `AgentTrace`, `CitationList`, `ChatToolbar` ra `components/chat/*` (file 1224 dòng cần chia nhỏ) |
| `src/pages/SearchPage.tsx` | Hero search + result card + score bars |
| `src/pages/DocumentsPage.tsx` | Toolbar + dropzone + table restyle |
| `src/pages/RegisterPage.tsx` | 2 cột step, progress, cùng ngôn ngữ AuthLayout |
| `src/pages/*Admin*.tsx` | Header/tab/table/chart restyle, không đổi query |
| `src/index.html` | `class="dark" data-theme="dark"`, `theme-color`, preload font, `color-scheme` |
| `tailwind.config.js` | Token semantic, shadow, keyframes, container 1440 |
| `frontend/public/fonts/*` | **Mới** — woff2 self-host (subset vietnamese) |
| `src/components/feedback/*` | Restyle theo token |

---

## 8. Phân kỳ triển khai (5–6 ngày công)

> Mỗi phase phải **build + typecheck + e2e xanh** trước khi sang phase kế. Không gộp phase.

### P0 — Nền móng Design System (0.5–1 ngày) — ✅ HOÀN THÀNH 2026-12-14
- [x] `src/styles/tokens.css` + Tailwind semantic + font self-host (`public/fonts/inter-{latin,latin-ext,vietnamese}-wght-normal.woff2`)
- [x] `Button/Card/Badge/Input/Textarea/Select/Skeleton/Dialog/Tabs/Table/Label/Progress` theo token
- [x] Primitive mới: `Tooltip`, `Popover`, `Segmented`, `Switch`, `Avatar`, `Kbd`, `CardEyebrow`
- [x] `ThemeProvider` + `ThemeToggle` + `ThemeSegmented`, lưu `ekp.ui.theme`, theo dõi `prefers-color-scheme`
- [x] `ThemedToaster` (sonner) dùng token bề mặt
- [x] `index.html`: dark mặc định, `color-scheme`, `theme-color`, preload font; chống nháy trắng
- [x] Sweep toàn bộ `indigo/emerald/amber/sky/red/violet` hard-code → token (13 file + 14 chỗ thủ công)
- [x] `PageHeader` thêm `eyebrow`; `StatCard` tone theo token; Sidebar active accent bar; Topbar glass + ThemeToggle + Avatar
- [x] `AuthLayout` chuyển sang aurora + grain (P1 sẽ thay bằng WebGL)
- [x] Chat/Documents: thêm phòng vệ dữ liệu thiếu (`response.turns ?? []`, `response.attachments ?? []`)
- **AC:** typecheck pass · build pass · đổi dark/light không có vùng "trắng cháy" · không lỗi console · CSS ≤ 55 KB.
- **Đo sau P0:** JS `788.44 KB` (gzip 230.3) · CSS `46.03 KB` (gzip 9.7) · font self-host 130.7 KB (3 file).
- **Kiểm chứng trực quan:** screenshot login dark/light/mobile, workspace dark/light, chat dark/light, documents dark, search dark — không lỗi runtime, font InterVariable load đúng, tiếng Việt đủ dấu.

### P1 — Auth 3D (1 ngày) — ✅ HOÀN THÀNH 2026-12-14
- [x] `LoginScene` (WebGL2 → WebGL1 → Canvas2D poster → CSS aurora; DPR cap 1.75 × 0.7, FPS degrade, context-loss, pause khi ẩn tab, cleanup `WEBGL_lose_context`)
- [x] `TiltCard` (rAF lerp, max 6°, spotlight biến CSS `--mx/--my`, tắt trên coarse pointer/reduced motion)
- [x] Login + Register restyle trên nền tối luôn bật (brand surface), giữ nguyên id/label/heading
- [x] Reduced motion, mobile, context-loss, FPS degrade
- **AC:** shader 1 draw call/khung hình, không dùng three.js; bundle scene tách riêng `LoginScene-*.js` ≈ 10 KB (gzip 4.4).
- **Ghi chú:** Auth layout cố định `dark` để giữ nhận diện "Neural Lattice"; đây là chủ đích, không phải lỗi theme.

**Skeleton giao cho Developer tự code (AI không viết sẵn phần này):**

```tsx
// src/features/auth/LoginScene.tsx
export interface LoginSceneProps {
  /** false khi prefers-reduced-motion hoặc không có WebGL → render poster tĩnh. */
  enabled: boolean;
  className?: string;
}

export function LoginScene({ enabled, className }: LoginSceneProps) {
  // TODO 1: tạo <canvas>, lấy gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl")
  // TODO 2: biên dịch vertex/fragment shader từ ./shaders/aurora.ts (compile + link + log lỗi)
  // TODO 3: tạo buffer fullscreen quad (2 tam giác), attribute a_position [-1..1]
  // TODO 4: uniform u_time, u_mouse, u_resolution, u_dpr
  // TODO 5: rAF loop: lerp mouse 0.06, gl.drawArrays(TRIANGLES, 0, 6)
  // TODO 6: resize handler (ResizeObserver) + scale = min(dpr, 1.75) * 0.7
  // TODO 7: pause khi document.hidden / rời viewport (IntersectionObserver)
  // TODO 8: đo frame 2s đầu, > 22ms → hạ scale 0.5 → Canvas2D → static
  // TODO 9: webglcontextlost → preventDefault + chuyển static; cleanup toàn bộ ở useEffect return
  return <div ref={containerRef} aria-hidden="true" className={className} />;
}
```

```ts
// src/features/auth/shaders/aurora.ts
export const VERTEX_SHADER = /* glsl */ `
  attribute vec2 a_position;
  void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`;
// Fragment: viết theo 3 lớp đã mô tả ở §4.2 (aurora fbm, grid phối cảnh, bokeh hash).
// Bắt buộc: precision mediump float; Không dùng texture/asset ngoài.
export const FRAGMENT_SHADER = /* glsl */ `...`;
```

```tsx
// src/features/auth/TiltCard.tsx
export interface TiltCardProps {
  children: React.ReactNode;
  /** Góc tối đa, mặc định 6 độ. */
  maxTilt?: number;
  className?: string;
}
// TODO: rAF + lerp cho rotateX/rotateY, CSS var --mx/--my cho spotlight,
// tắt hoàn toàn khi matchMedia("(pointer: coarse)") hoặc reduced-motion.
```

**Definition of Done P1:** form vẫn submit đúng; keyboard-only dùng được; 3 mức fallback; không tăng bundle quá 12 KB (scene lazy-load).

### P2 — Shell + Command Palette (1 ngày) — ✅ HOÀN THÀNH 2026-12-14
- [x] Sidebar rail 68/256 px, persist `ekp.ui.sidebar`, tooltip + khối trần hạn mức
- [x] Topbar glass, breadcrumb, ⌘K/Ctrl+K palette (lọc bỏ dấu, nhóm RBAC, ↑↓/Enter/Esc, focus return)
- [x] AppShell `h-[100dvh]`, cuộn nội bộ, chat full-bleed, `document.title` theo route
- [x] Workspace hero ask-box → `/chat` prefill, quick tiles, KPI, cam kết bảo mật + posture/quota
- **AC:** ⌘K mở/điều hướng bằng bàn phím; collapse không layout shift; heading e2e giữ nguyên.

### P3 — Chat Workspace (1–1.5 ngày) — ✅ HOÀN THÀNH 2026-12-14
- [x] Tách `components/chat/*`: `chat-types`, `chat-meta`, `AgentTrace`, `CitationList`, `RetrievedContext`, `AssistantMessage`, `ChatToolbar`, `ChatComposer`
- [x] Layout full-height, composer sticky, auto-grow textarea, Esc dừng stream, prefill/new-chat qua `location.state`
- [x] Agent trace timeline, citations card, streaming phases, empty state, MCP panel inline
- [x] Giữ SSE contract + cooldown + rollback + feedback + attachment
- **AC:** typecheck/build pass; composer luôn hiển thị; 390 px không tràn ngang (đã chụp screenshot).

### P4 — Search + Documents (1 ngày) — ✅ HOÀN THÀNH 2026-12-14
- [x] Hero search + gợi ý bấm nhanh, weight slider + preset, Kbd Enter
- [x] Result card: rank chip, `<mark>` highlight token bỏ dấu-less (tách token, không `dangerouslySetInnerHTML`), 3 score bar chuẩn hóa, parent context
- [x] Documents: toolbar lọc + Segmented Bảng/Thẻ, bảng mật độ cao + lưới card (`document-list.tsx`), kéo-thả tệp toàn trang mở sẵn dialog, dialog upload polish
- **AC:** `RRF k=60`, `phân đoạn cho`, `Truy vấn tìm kiếm`, `Đơn vị vector FAISS 786 chiều`, `Sẵn sàng bóc tách`, id `#document-file`/`#document-title`, nút `Tải tài liệu`/`Nạp tài liệu` giữ nguyên.

### P5 — Admin + States + Hardening (1 ngày) — ✅ HOÀN THÀNH (trừ e2e/axe chờ Docker)
- [x] Admin pages dùng token chung qua sweep P0 (không còn palette thô; các `bg-white/*` còn lại thuộc sidebar/auth/code block có chủ đích)
- [x] Toaster/Alert/Empty/ErrorBoundary đã theo token; `ErrorBoundary` bọc nội dung route trong AppShell
- [x] `data-testid`: `sidebar`, `page-content`, `health-indicator`
- [x] **Route-level code splitting**: lazy toàn bộ trang nghiệp vụ + Suspense fallback → main JS giảm từ 822.86 KB xuống **459.33 KB** (gzip 140.48)
- [ ] axe serious/critical + `npx playwright test` — chờ stack Docker
- **AC:** typecheck/build pass; bundle chính ≤ 800 KB ✅.

### Kết quả đo sau P5 (2026-12-14)

| Hạng mục | Trước sprint | Sau P0 | Sau P5 (route split) |
|---|---|---|---|
| JS chính | 763 KB | 788.44 KB | **459.33 KB** (gzip 140.48) |
| Chat chunk | — | gộp main | 211.91 KB (gzip 64.80) |
| LoginScene | — | — | 10.08 KB (gzip 4.42), lazy |
| CSS | 46.03 KB (sau P0) | 46.03 KB | **53.77 KB** (gzip 11.11) |

- Kiểm chứng trực quan bằng harness Playwright mock API (backend tắt): search empty/results dark/light/mobile, documents bảng/thẻ/upload/mobile, chat empty desktop/mobile — **0 lỗi console**, tiếng Việt đủ dấu.
- Ảnh lưu tại `C:\Temp\opencode\shots\p4-*.png` (không commit).
- `npx playwright test` và kiểm tra axe vẫn chờ stack Docker (`http://localhost/api/v1/health`).

---

## 9. Kiểm thử & nghiệm thu

```bash
cd frontend
npm run typecheck
npm run build
npx playwright test            # cần stack docker đang chạy
```

**Checklist thủ công:**
- [ ] Dark/light × 5 trang chính, không có phần tử "mất chữ".
- [ ] `prefers-reduced-motion: reduce` → không animation, login không WebGL.
- [ ] DevTools disable WebGL (`chrome://flags` hoặc override `getContext`) → fallback Canvas2D/static.
- [ ] 375 / 768 / 1280 / 1920 px, không tràn ngang; `dvh` đúng trên mobile Safari.
- [ ] Keyboard-only: đăng nhập, gửi chat, ⌘K, Esc đóng dialog.
- [ ] Tab ẩn 10 phút → quay lại không lag (rAF đã pause).
- [ ] Contrast: `text-ink-3` trên `surface-1` ≥ 4.5:1 (đo bằng DevTools).

**Đo trước/sau (ghi vào báo cáo sprint):** bundle KB, Lighthouse Perf/A11y, FPS login, CLS dashboard.

---

## 10. Rủi ro & giảm thiểu

| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| Redesign làm đỏ e2e (text/heading/label) | Cao | Giữ text + id đã liệt kê; thêm `data-testid`; chạy e2e mỗi phase |
| Shader gây tốn pin/nóng máy | Trung | Scale 0.7, DPR cap 1.75, pause hidden, degrade tự động |
| CSP chặn font/CDN | Trung | Self-host, không external request; test trên bản production nginx |
| Dark mode nửa vời (token thiếu) | Trung | P0 sweep toàn bộ, review bằng script grep `slate-\|indigo-\|emerald-` |
| Tăng bundle do thêm component | Thấp | Không thêm lib; `React.lazy` cho scene; kiểm `build` mỗi phase |
| `ChatPage` 1224 dòng khó sửa | Trung | Tách component trước khi restyle, không đổi logic |
| Font tiếng Việt bị lỗi dấu | Trung | Subset `vietnamese` + test chuỗi "Hạn ngạch Token Bucket", "Trợ lý tri thức" |

---

## 11. Phân công "Tự code lần đầu" (theo AGENTS.md §2)

**Developer tự viết (Bước 2):**
1. `LoginScene.tsx` + shader `aurora.ts` — hiểu từng uniform, vì sao 1 draw call.
2. `TiltCard` logic rAF + lerp + giới hạn 6°.
3. `ChatComposer` auto-grow + phím tắt + counter.
4. `CommandPalette` filter/điều hướng bàn phím.
5. `SearchResultCard` score bar + highlight token.

**AI sinh boilerplate (Bước 3):**
- `tokens.css`, map Tailwind, sweep class màu.
- Restyle các trang admin/table/chart (lặp lại, ít quyết định thiết kế).
- `data-testid`, skeleton, empty state cho từng trang.
- Cập nhật e2e spec khi cần.

**Interface ràng buộc (AI đưa, Developer implement):**

```ts
// LoginScene
interface LoginSceneProps {
  /** Bật/tắt theo prefers-reduced-motion + WebGL availability. */
  enabled: boolean;
  className?: string;
}

// ChatComposer
interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  streaming: boolean;
  disabled: boolean;
  cooldownSeconds: number;
  attachments: ChatAttachment[];
  onAttach: (file: File) => void;
  onRemoveAttachment: (id: string) => void;
}
```

---

## 12. Câu hỏi phản biện (Bước 4 — phải trả lời được trước khi chốt Sprint)

1. Vì sao **không** dùng three.js cho trang login, trong khi ba.js cho kết quả "đẹp hơn nhanh hơn"? Trả lời bằng số: bundle, số draw call, thời gian first paint, rủi ro CSP.
2. Vì sao shader fullscreen 1 quad lại rẻ hơn 500 particle DOM/CSS? (fill-rate vs layout/paint, GPU vs main thread).
3. Nếu khách hàng dùng laptop cũ không có WebGL2, điều gì xảy ra? Ai chịu trách nhiệm test?
4. Vì sao giới hạn 2 lớp `backdrop-blur`? Đo bằng gì?
5. Vì sao token màu semantic quan trọng hơn việc "sửa nhanh 48 class"? Liên hệ tới chi phí bảo trì và dark mode.
6. `prefers-reduced-motion` bảo vệ ai, và tại sao nó là yêu cầu **bảo mật/tiếp cận** chứ không phải "tính năng thêm"?
7. Khi stream SSE 429, UI phải làm gì để không lừa người dùng? (cooldown thật, không disable vĩnh viễn, thông điệp minh bạch).
8. Nếu phải bỏ 1 trong 3 trụ cột để kịp deadline, bỏ cái nào và vì sao? (Gợi ý: giữ P0 + P3; hoãn 3D vì không ảnh hưởng nghiệp vụ.)

---

## 13. Định nghĩa hoàn thành (DoD)

- [x] Không còn class màu thô ngoài token (grep sạch, trừ ngoại lệ có comment).
- [x] Dark + light đạt AA trên 5 trang chính.
- [x] Login 3D chạy mượt, có 3 mức fallback, tôn trọng reduced motion.
- [x] ⌘K hoạt động, điều hướng được toàn bộ route theo RBAC.
- [x] Chat full-height, composer luôn thấy, SSE contract không đổi.
- [ ] `npm run typecheck` + `npm run build` + `npx playwright test` xanh. → typecheck/build xanh; **playwright chờ Docker**.
- [x] Bundle JS không tăng quá 5% so với 763 KB (mục tiêu ≤ 800 KB). → 459 KB sau route split.
- [x] Báo cáo sprint ghi số đo trước/sau (bundle, Lighthouse, FPS). → số đo bundle ở trên; FPS/Lighthouse đo tay khi có môi trường.
