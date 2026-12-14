import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FolderSearch,
  Lock,
  Mail,
  Plug,
  RefreshCw,
  ShieldCheck,
  Unlink2,
} from "lucide-react";
import { toast } from "sonner";
import { integrationsApi } from "@/lib/api";
import { describeApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/feedback/alert";
import { Spinner } from "@/components/feedback/spinner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { GOOGLE_OAUTH_CHANNEL, GOOGLE_OAUTH_RETURN_KEY } from "./GoogleOAuthCallbackPage";

const SERVICE_CAPABILITIES = [
  {
    icon: FolderSearch,
    title: "Google Drive Search",
    desc: "Tìm kiếm tên & ID tệp Docs/Sheets (chỉ đọc metadata, không tải file thô).",
  },
  {
    icon: FileText,
    title: "Google Docs",
    desc: "Đọc tóm tắt văn bản; tạo tài liệu mới hoặc chèn đoạn văn qua HITL.",
  },
  {
    icon: FileSpreadsheet,
    title: "Google Sheets",
    desc: "Đọc vùng ô/tab bảng tính; tạo sheet mới hoặc thêm dòng dữ liệu qua HITL.",
  },
  {
    icon: Calendar,
    title: "Google Calendar",
    desc: "Xem lịch họp sắp tới; tạo hoặc cập nhật sự kiện lịch qua HITL.",
  },
  {
    icon: Mail,
    title: "Gmail",
    desc: "Tìm & đọc tóm tắt email; chỉ tạo bản nháp (Draft) qua HITL, không tự ý gửi.",
  },
];

/** Mở Google OAuth Popup cùng origin callback; tự fallback sang redirect cùng tab nếu bị chặn popup. */
export async function launchGoogleOAuthPopup(
  onCompleted: () => void | Promise<void>,
  returnPath = "/integrations",
): Promise<void> {
  const redirectUri = `${window.location.origin}/oauth/google/callback`;
  const started = await integrationsApi.startGoogleOAuth(redirectUri);

  const width = 520;
  const height = 660;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    started.authorize_url,
    "ekp_google_oauth",
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
  );

  if (!popup) {
    try {
      window.sessionStorage.setItem(GOOGLE_OAUTH_RETURN_KEY, returnPath);
    } catch {
      // Bỏ qua lỗi sessionStorage.
    }
    window.location.assign(started.authorize_url);
    return;
  }

  let finished = false;
  let channel: BroadcastChannel | null = null;

  const cleanup = () => {
    window.removeEventListener("message", handleMessage);
    window.clearInterval(pollTimer);
    if (channel) {
      channel.close();
      channel = null;
    }
  };

  const handlePayload = (data: unknown) => {
    if (finished || typeof data !== "object" || data === null) return;
    const msg = data as { type?: string; ok?: boolean; email?: string; error?: string };
    if (msg.type !== "ekp:google-oauth-done") return;
    finished = true;
    cleanup();
    if (msg.ok) {
      toast.success(`Đã kết nối Google Workspace (${msg.email ?? "thành công"})`);
      void onCompleted();
    } else {
      toast.error(msg.error || "Kết nối Google Workspace không thành công.");
    }
  };

  const handleMessage = (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    handlePayload(event.data);
  };

  window.addEventListener("message", handleMessage);
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(GOOGLE_OAUTH_CHANNEL);
      channel.onmessage = (event) => handlePayload(event.data);
    }
  } catch {
    // Fallback chỉ dùng postMessage.
  }

  const pollTimer = window.setInterval(() => {
    if (popup.closed && !finished) {
      finished = true;
      cleanup();
      void onCompleted();
    }
  }, 600);
}

/** Trang Tích hợp Google Workspace dành cho mọi nhân viên trong Tenant. */
export function IntegrationsPage() {
  const queryClient = useQueryClient();
  const [connecting, setConnecting] = useState(false);

  const statusQuery = useQuery({
    queryKey: ["integrations", "google-status"],
    queryFn: integrationsApi.googleStatus,
  });

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(GOOGLE_OAUTH_CHANNEL);
    ch.onmessage = () => {
      void queryClient.invalidateQueries({ queryKey: ["integrations", "google-status"] });
    };
    return () => ch.close();
  }, [queryClient]);

  const disconnectMutation = useMutation({
    mutationFn: integrationsApi.disconnectGoogle,
    onSuccess: async (res) => {
      toast.success(
        res.revoked_remote
          ? "Đã ngắt kết nối và thu hồi quyền Google thành công."
          : "Đã xóa kết nối Google khỏi workspace hiện tại.",
      );
      await queryClient.invalidateQueries({ queryKey: ["integrations", "google-status"] });
    },
    onError: (err) => toast.error(describeApiError(err, "Không thể ngắt kết nối Google.")),
  });

  const handleConnect = async () => {
    if (connecting) return;
    setConnecting(true);
    try {
      await launchGoogleOAuthPopup(
        () => queryClient.invalidateQueries({ queryKey: ["integrations", "google-status"] }),
        "/integrations",
      );
    } catch (err) {
      toast.error(describeApiError(err, "Không thể khởi tạo phiên Google OAuth."));
    } finally {
      setConnecting(false);
    }
  };

  const info = statusQuery.data;
  const oauthReady = Boolean(info?.platform_oauth_configured || info?.tenant_oauth_configured);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tích hợp Google cá nhân"
        description="Kết nối tài khoản Google qua OAuth2 PKCE để AI Agent thao tác nhanh với Docs, Sheets, Calendar, Drive và Gmail ngay trên Web Chat."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void statusQuery.refetch()}
            disabled={statusQuery.isFetching}
          >
            <RefreshCw className={statusQuery.isFetching ? "animate-spin" : undefined} /> Làm mới
          </Button>
        }
      />

      <Alert variant="info" title="Privacy Shield: Bảo vệ tuyệt đối tài khoản Google cá nhân của bạn">
        <ul className="mt-1 list-disc space-y-1 pl-4 text-xs">
          <li>
            Mọi token OAuth được mã hóa <strong>AES-256-GCM + PBKDF2</strong> và khóa hai lớp bằng{" "}
            <strong>PostgreSQL FORCE RLS</strong> theo đúng <code>(tenant_id, user_id)</code>.
          </li>
          <li>
            <strong>Quản trị viên doanh nghiệp KHÔNG thể xem</strong> danh sách nhân viên nào đang nối tài khoản
            nào, không đọc được token, không gọi được Google thay bạn và không xuất được các lượt chat dùng Google
            qua <code>/chat/export</code>.
          </li>
          <li>
            Mọi lệnh <strong>Ghi / Tạo mới / Chèn dòng / Soạn nháp</strong> đều tạm dừng chờ chính bạn bấm{" "}
            <strong>Xác nhận thực thi (Human-in-the-Loop)</strong>.
          </li>
        </ul>
      </Alert>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Plug className="h-4 w-4 text-indigo-600" />
              Kết nối Google Workspace MCP
              {info?.connected ? (
                <Badge variant="success" className="ml-1">
                  <CheckCircle2 className="mr-1 h-3 w-3" /> Đã kết nối
                </Badge>
              ) : (
                <Badge variant="outline">Chưa kết nối</Badge>
              )}
            </CardTitle>
            <CardDescription>
              {info?.allowed_domain
                ? `Doanh nghiệp yêu cầu email Google Workspace thuộc domain @${info.allowed_domain}`
                : "Hỗ trợ cả tài khoản Google Workspace doanh nghiệp lẫn Google cá nhân (@gmail.com)"}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {info?.connected ? (
              <>
                <Button variant="outline" size="sm" onClick={() => void handleConnect()} disabled={connecting}>
                  {connecting ? <Spinner className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />} Kết nối lại / Đổi tài khoản
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => disconnectMutation.mutate()}
                  disabled={disconnectMutation.isPending}
                >
                  {disconnectMutation.isPending ? <Spinner className="h-3.5 w-3.5" /> : <Unlink2 className="h-3.5 w-3.5" />}{" "}
                  Ngắt kết nối & Thu hồi
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                onClick={() => void handleConnect()}
                disabled={connecting || !info?.tenant_enabled || !oauthReady}
              >
                {connecting ? <Spinner className="h-3.5 w-3.5" /> : <Plug className="h-3.5 w-3.5" />} Kết nối với Google (OAuth)
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {!info?.tenant_enabled ? (
            <Alert variant="warning" title="Tính năng đang tạm tắt bởi Quản trị viên Tenant">
              Quản trị viên của doanh nghiệp hiện tại đã tắt tích hợp Google Workspace trong cài đặt hệ thống.
            </Alert>
          ) : null}

          {info && !oauthReady ? (
            <Alert variant="warning" title="Hệ thống chưa cấu hình Google OAuth Client">
              Cần cấu hình <code>GOOGLE_OAUTH_CLIENT_ID</code> / <code>GOOGLE_OAUTH_CLIENT_SECRET</code> ở backend{" "}
              <code>.env</code> hoặc cấu hình Client riêng trong tab <strong>Google Workspace (Admin)</strong>.
            </Alert>
          ) : null}

          {info?.connected ? (
            <div className="grid gap-3 rounded-lg border bg-muted/25 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Tài khoản Google</p>
                <p className="mt-1 font-medium text-foreground">{info.google_email}</p>
                {info.google_name ? <p className="text-[11px] text-muted-foreground">{info.google_name}</p> : null}
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Nguồn OAuth App</p>
                <p className="mt-1 font-mono font-medium">
                  {info.oauth_source === "tenant" ? "Enterprise Client nội bộ" : "Platform Default App"}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Chính sách Ghi của Tenant</p>
                <p className="mt-1 flex items-center gap-1 font-medium">
                  {info.tenant_allow_write ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Đọc + Ghi (Bắt buộc HITL)
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5 text-amber-600" /> Chỉ Đọc (Read-Only)
                    </>
                  )}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Access Token hết hạn</p>
                <p className="mt-1 font-medium">
                  {info.token_expires_at ? formatDateTime(info.token_expires_at) : "Tự làm mới tự động"}
                </p>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SERVICE_CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <div key={cap.title} className="flex gap-3 rounded-lg border bg-card p-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-300">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">{cap.title}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{cap.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
