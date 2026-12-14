import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Eye, EyeOff, Lock, LogIn, Mail, ShieldCheck } from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { AuthLayout } from "@/features/auth/AuthLayout";
import { TiltCard } from "@/features/auth/TiltCard";
import { ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardEyebrow,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/feedback/alert";
import { Spinner } from "@/components/feedback/spinner";

/** Đăng nhập email/mật khẩu; chống dò mật khẩu phía backend trả 429 kèm Retry-After. */
export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = (location.state as { from?: string } | null)?.from ?? "/workspace";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Không thể kết nối máy chủ. Vui lòng kiểm tra đường truyền và thử lại.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <TiltCard>
        <Card className="glass-strong overflow-hidden border-white/10 shadow-float">
          <CardHeader className="gap-3 pb-3">
            <div className="flex items-center justify-between gap-3">
              <CardEyebrow>Workspace Access</CardEyebrow>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-success/25 bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                TLS · Phiên bảo mật
              </span>
            </div>
            <CardTitle className="text-[1.4rem] leading-tight tracking-[-0.02em]">
              Đăng nhập workspace
            </CardTitle>
            <CardDescription>
              Sử dụng tài khoản doanh nghiệp của bạn để truy cập kho tri thức được phân quyền.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
              {error ? (
                <Alert variant="destructive" title="Đăng nhập thất bại">
                  {error}
                </Alert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="email">Email doanh nghiệp</Label>
                <div className="relative">
                  <Mail
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder="ban@congty.vn"
                    className="h-11 pl-10 text-sm"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Mật khẩu</Label>
                  <span className="text-[10px] text-muted-foreground">
                    Tối thiểu 8 ký tự khi tạo mới
                  </span>
                </div>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    placeholder="••••••••"
                    className="h-11 pl-10 pr-11 text-sm"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    aria-label={showPassword ? "Ẩn mật khẩu" : "Hiển thị mật khẩu"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="h-11 w-full bg-[linear-gradient(115deg,hsl(var(--primary)),hsl(var(--brand-2)))] text-white shadow-glow transition-[filter,transform] hover:brightness-110 active:translate-y-px"
                disabled={submitting}
              >
                {submitting ? <Spinner /> : <LogIn />}
                {submitting ? "Đang xác thực…" : "Đăng nhập"}
              </Button>
            </form>

            <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
              <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" /> Fail-closed mặc định
              </span>
              <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
            </div>

            <div className="text-center text-xs text-muted-foreground">
              Chưa có tài khoản doanh nghiệp?{" "}
              <Link
                to="/register"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Đăng ký và tạo Tenant
              </Link>
            </div>
          </CardContent>
        </Card>
      </TiltCard>

      <p className="mt-4 text-center text-[10px] leading-relaxed text-white/45">
        Hệ thống ghi nhận mọi lần đăng nhập thất bại. Sau 5 lần sai trên cùng email/IP trong 5 phút,
        tài khoản tạm bị chặn theo chính sách chống dò mật khẩu.
      </p>
    </AuthLayout>
  );
}
