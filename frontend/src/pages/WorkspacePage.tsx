import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  FileStack,
  FolderTree,
  Gauge,
  Lock,
  MessageSquareText,
  Search,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { dashboardApi } from "@/lib/api";
import { describeApiError } from "@/lib/api-client";
import { roleLabel } from "@/lib/labels";
import { formatNumber } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { StatCard } from "@/components/layout/stat-card";
import { Card, CardContent, CardEyebrow, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert } from "@/components/feedback/alert";
import { EmptyState } from "@/components/feedback/empty-state";

const QUICK_ACTIONS = [
  {
    to: "/chat",
    icon: MessageSquareText,
    title: "Hỏi trợ lý tri thức",
    description: "Câu trả lời streaming kèm trích dẫn nguồn.",
    accent: "bg-primary/10 text-primary",
  },
  {
    to: "/search",
    icon: Search,
    title: "Tìm kiếm lai",
    description: "FAISS + FTS hợp nhất bằng RRF.",
    accent: "bg-info/10 text-info",
  },
  {
    to: "/documents",
    icon: FileStack,
    title: "Kho tài liệu",
    description: "Tải lên, phân cấp Parent-Child.",
    accent: "bg-success/10 text-success",
  },
];

const EXAMPLE_ASKS = [
  "Quy trình nghỉ phép của nhân viên?",
  "Chính sách bảo mật dữ liệu khách hàng?",
  "Điều kiện bảo hành sản phẩm?",
];

/** Dashboard cấp 3 (Employee Workspace): hỏi nhanh, KPI phiên làm việc và tư thế bảo mật. */
export function WorkspacePage() {
  const { me, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [draft, setDraft] = useState("");
  const workspaceQuery = useQuery({
    queryKey: ["dashboard", "workspace"],
    queryFn: dashboardApi.workspace,
  });

  const data = workspaceQuery.data;
  const displayName = data?.user_name ?? me?.email.split("@")[0] ?? "bạn";

  const ask = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed.length < 2) return;
    navigate("/chat", { state: { prefill: trimmed, at: Date.now() } });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    ask(draft);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Không gian làm việc"
        title={`Xin chào, ${displayName}`}
        description="Mọi tìm kiếm và câu trả lời đều bị giới hạn trong phạm vi được cấp quyền của doanh nghiệp."
        actions={
          data ? (
            <Badge variant="success" className="h-7 px-3">
              <span className="mr-1 h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" /> Phiên hợp lệ
            </Badge>
          ) : null
        }
      />

      {workspaceQuery.isError ? (
        <Alert variant="destructive" title="Không tải được thông tin workspace">
          {describeApiError(workspaceQuery.error, "Vui lòng thử tải lại trang.")}
        </Alert>
      ) : null}

      <section
        className="relative overflow-hidden rounded-2xl border border-hairline bg-card shadow-card"
        data-testid="workspace-hero"
      >
        <div className="pointer-events-none absolute inset-0 bg-aurora opacity-[0.22] dark:opacity-30" aria-hidden="true" />
        <div className="grain pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="relative grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.4fr_0.6fr] lg:p-8">
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                <Sparkles className="h-3 w-3 text-primary" aria-hidden="true" />
                Knowledge Copilot
              </p>
              <h2 className="text-balance text-xl font-semibold tracking-[-0.02em] sm:text-2xl">
                Hỏi kho tri thức bằng ngôn ngữ tự nhiên
              </h2>
              <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
                Truy xuất FAISS + PostgreSQL FTS, nén ngữ cảnh 3 tầng rồi mới gọi mô hình. Không đủ ngữ
                cảnh, trợ lý từ chối suy đoán thay vì bịa câu trả lời.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Sparkles
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-primary"
                  aria-hidden="true"
                />
                <Input
                  className="h-11 pl-10 text-sm"
                  placeholder="Ví dụ: Quy trình nghỉ phép của nhân viên gồm những bước nào?"
                  value={draft}
                  maxLength={500}
                  onChange={(event) => setDraft(event.target.value)}
                  aria-label="Câu hỏi nhanh cho trợ lý tri thức"
                />
              </div>
              <Button type="submit" className="h-11" disabled={draft.trim().length < 2}>
                Hỏi trợ lý <ArrowRight />
              </Button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5">
              {EXAMPLE_ASKS.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => ask(example)}
                  className="rounded-full border border-hairline bg-card/60 px-2.5 py-1 text-[10px] text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-1">
            {QUICK_ACTIONS.map((action) => (
              <Link
                key={action.to}
                to={action.to}
                className="group flex items-center gap-3 rounded-xl border border-hairline bg-card/70 p-3 transition-all hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-raise"
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${action.accent}`}>
                  <action.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 text-xs font-semibold">
                    {action.title}
                    <ArrowUpRight className="h-3 w-3 -translate-x-1 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                    {action.description}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {workspaceQuery.isLoading
          ? Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-[104px] rounded-xl" />
            ))
          : (
            <>
              <StatCard
                label="Doanh nghiệp"
                value={data?.tenant_name ?? "—"}
                hint={data?.role ? roleLabel(data.role) : undefined}
                icon={FolderTree}
                tone="indigo"
              />
              <StatCard
                label="Phòng ban"
                value={data?.department_name ?? "Toàn doanh nghiệp"}
                hint={
                  data?.department_name
                    ? "Phạm vi dữ liệu giới hạn theo phòng ban"
                    : "Bạn đang truy cập tài liệu toàn Tenant"
                }
                icon={UserRound}
                tone="sky"
              />
              <StatCard
                label="Tài liệu có thể tra cứu"
                value={formatNumber(data?.accessible_documents_count ?? 0)}
                hint="Đã áp dụng ACL phòng ban và phạm vi Tenant"
                icon={FileStack}
                tone="emerald"
              />
              <StatCard
                label="Vai trò của bạn"
                value={roleLabel(data?.role ?? me?.role)}
                hint={data?.email ?? me?.email ?? ""}
                icon={ShieldCheck}
                tone="violet"
              />
            </>
          )}
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardEyebrow>Security commitments</CardEyebrow>
            <CardTitle className="flex items-center gap-1.5 text-base">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" /> Cam kết bảo mật dữ liệu doanh nghiệp
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5 rounded-lg border border-hairline bg-muted/20 p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" /> Cách ly đa khách thuê
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Mọi truy vấn gắn Tenant Context và đối soát Membership; PostgreSQL RLS bảo vệ thêm ở
                tầng CSDL.
              </p>
            </div>
            <div className="space-y-1.5 rounded-lg border border-hairline bg-muted/20 p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" /> Không lưu file gốc
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Tài liệu được băm SHA-256, bóc tách văn bản rồi hủy buffer nhị phân ngay trong RAM
                (Zero Raw Storage).
              </p>
            </div>
            <div className="space-y-1.5 rounded-lg border border-hairline bg-muted/20 p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" /> Trích dẫn kiểm chứng
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Câu trả lời RAG luôn kèm chunks và citations; thiếu ngữ cảnh phù hợp thì từ chối suy
                đoán.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardEyebrow>Tenant posture</CardEyebrow>
            <CardTitle className="flex items-center gap-1.5 text-base">
              <Lock className="h-4 w-4 text-info" aria-hidden="true" /> Tư thế bảo mật
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="space-y-2 text-[11px]">
              <li className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Row-Level Security</span>
                <Badge variant="success">Bật</Badge>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Zero Raw Storage</span>
                <Badge variant="success">Bật</Badge>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Phạm vi dữ liệu</span>
                <Badge variant="info" className="max-w-[140px] truncate">
                  {data?.department_name ?? "Toàn Tenant"}
                </Badge>
              </li>
            </ul>
            <div className="space-y-2 border-t border-hairline pt-3">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <Gauge className="h-3 w-3" aria-hidden="true" /> Trần hạn mức
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-hairline bg-muted/20 px-2.5 py-1.5">
                  <p className="numeric text-sm font-semibold">30 RPM</p>
                  <p className="text-[9px] text-muted-foreground">chia sẻ theo Tenant</p>
                </div>
                <div className="rounded-lg border border-hairline bg-muted/20 px-2.5 py-1.5">
                  <p className="numeric text-sm font-semibold">16K TPM</p>
                  <p className="text-[9px] text-muted-foreground">token bucket</p>
                </div>
              </div>
            </div>
            {isAdmin ? (
              <Button variant="outline" size="sm" className="w-full" onClick={() => navigate("/admin/tenant")}>
                Xem hạn ngạch chi tiết <ArrowUpRight />
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {workspaceQuery.isError ? (
        <EmptyState
          icon={ShieldCheck}
          title="Phiên đăng nhập có thể đã thay đổi"
          description="Nếu bạn vừa bị quản trị viên thay đổi vai trò hoặc phòng ban, hãy tải lại trang để nhận quyền mới."
        />
      ) : null}
    </div>
  );
}
