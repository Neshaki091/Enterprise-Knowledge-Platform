import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Building2,
  Check,
  Eye,
  EyeOff,
  Lock,
  Mail,
  UserPlus,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { AuthLayout } from "@/features/auth/AuthLayout";
import { TiltCard } from "@/features/auth/TiltCard";
import { ApiError } from "@/lib/api-client";
import { slugify } from "@/lib/utils";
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

const SLUG_PATTERN = /^[a-z0-9-]{2,100}$/;

/** Đăng ký tài khoản OWNER và khởi tạo doanh nghiệp (Tenant) mới, sau đó tự đăng nhập. */
export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [tenantSlug, setTenantSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slugTouched) setTenantSlug(slugify(tenantName));
  }, [tenantName, slugTouched]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }
    if (password.length < 8) {
      setError("Mật khẩu cần tối thiểu 8 ký tự.");
      return;
    }
    if (!SLUG_PATTERN.test(tenantSlug)) {
      setError("Slug doanh nghiệp chỉ gồm chữ thường, số và dấu gạch nối (tối thiểu 2 ký tự).");
      return;
    }

    setSubmitting(true);
    try {
      await register({
        email: email.trim(),
        password,
        full_name: fullName.trim(),
        tenant_name: tenantName.trim(),
        tenant_slug: tenantSlug,
      });
      navigate("/workspace", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Không thể tạo tài khoản lúc này. Vui lòng thử lại sau.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const filledSteps = [
    fullName.trim().length >= 2,
    /\S+@\S+\.\S+/.test(email.trim()),
    password.length >= 8,
    password.length >= 8 && password === confirmPassword,
    tenantName.trim().length >= 2,
    SLUG_PATTERN.test(tenantSlug),
  ].filter(Boolean).length;
  const completion = Math.round((filledSteps / 6) * 100);

  return (
    <AuthLayout>
      <TiltCard>
        <Card className="glass-strong overflow-hidden border-white/10 shadow-float">
          <CardHeader className="gap-3 pb-3">
            <div className="flex items-center justify-between gap-3">
              <CardEyebrow>Create Workspace</CardEyebrow>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-info/25 bg-info/10 px-2 py-0.5 text-[10px] font-medium text-info">
                Gói khởi tạo FREE
              </span>
            </div>
            <CardTitle className="text-[1.4rem] leading-tight tracking-[-0.02em]">
              Tạo doanh nghiệp trên nền tảng
            </CardTitle>
            <CardDescription>
              Tài khoản đầu tiên trở thành Chủ sở hữu (OWNER) của Tenant mới với gói khởi tạo FREE.
            </CardDescription>
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>Hồ sơ khởi tạo</span>
                <span className="numeric">
                  {filledSteps}/6 · {completion}%
                </span>
              </div>
              <div
                className="h-1 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={completion}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Mức hoàn thiện hồ sơ đăng ký"
              >
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,hsl(var(--info)),hsl(var(--primary)),hsl(var(--brand-2)))] transition-[width] duration-300"
                  style={{ width: `${completion}%` }}
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
              {error ? (
                <Alert variant="destructive" title="Không thể đăng ký">
                  {error}
                </Alert>
              ) : null}

              <div className="space-y-3">
                <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  <UserRound className="h-3 w-3" aria-hidden="true" /> Chủ sở hữu
                </p>

                <div className="space-y-1.5">
                  <Label htmlFor="fullName">Họ và tên</Label>
                  <div className="relative">
                    <UserRound
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      id="fullName"
                      required
                      minLength={2}
                      maxLength={255}
                      autoComplete="name"
                      placeholder="Nguyễn An"
                      className="h-11 pl-10 text-sm"
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="register-email">Email doanh nghiệp</Label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      id="register-email"
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="owner@congty.vn"
                      className="h-11 pl-10 text-sm"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="register-password">Mật khẩu</Label>
                    <div className="relative">
                      <Lock
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        id="register-password"
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        placeholder="Tối thiểu 8 ký tự"
                        className="h-11 pl-10 pr-9 text-sm"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        aria-label={showPassword ? "Ẩn mật khẩu" : "Hiển thị mật khẩu"}
                      >
                        {showPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-password">Xác nhận</Label>
                    <div className="relative">
                      <Lock
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        id="confirm-password"
                        type={showPassword ? "text" : "password"}
                        required
                        autoComplete="new-password"
                        placeholder="Nhập lại"
                        className="h-11 pl-10 text-sm"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-hairline bg-muted/30 p-3.5">
                <p className="mb-3 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  <Building2 className="h-3 w-3" aria-hidden="true" /> Doanh nghiệp của bạn
                </p>
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="tenantName">Tên công ty</Label>
                    <Input
                      id="tenantName"
                      required
                      minLength={2}
                      maxLength={255}
                      placeholder="Công ty TNHH An Phát"
                      value={tenantName}
                      onChange={(event) => setTenantName(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="tenantSlug">Slug định danh (URL)</Label>
                    <div className="relative">
                      <Input
                        id="tenantSlug"
                        required
                        minLength={2}
                        maxLength={100}
                        pattern="^[a-z0-9\-]+$"
                        placeholder="an-phat"
                        className="pr-8 font-mono text-xs"
                        value={tenantSlug}
                        onChange={(event) => {
                          setSlugTouched(true);
                          setTenantSlug(event.target.value.toLowerCase());
                        }}
                      />
                      {SLUG_PATTERN.test(tenantSlug) ? (
                        <Check
                          className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-success"
                          aria-hidden="true"
                        />
                      ) : null}
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      Định danh duy nhất toàn hệ thống. Tự sinh từ tên công ty, có thể chỉnh lại.
                    </p>
                  </div>
                </div>
              </div>

              <Button
                type="submit"
                className="h-11 w-full bg-[linear-gradient(115deg,hsl(var(--primary)),hsl(var(--brand-2)))] text-white shadow-glow transition-[filter,transform] hover:brightness-110 active:translate-y-px"
                disabled={submitting}
              >
                {submitting ? <Spinner /> : <UserPlus />}
                {submitting ? "Đang khởi tạo doanh nghiệp…" : "Đăng ký & tạo doanh nghiệp"}
              </Button>
            </form>

            <div className="text-center text-xs text-muted-foreground">
              Đã có tài khoản?{" "}
              <Link
                to="/login"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Đăng nhập
              </Link>
            </div>
          </CardContent>
        </Card>
      </TiltCard>

      <p className="mt-4 text-center text-[10px] leading-relaxed text-white/45">
        Tenant mới được cấp ngân sách 30 RPM / 16.000 TPM và bật Row-Level Security ngay khi khởi tạo.
      </p>
    </AuthLayout>
  );
}
