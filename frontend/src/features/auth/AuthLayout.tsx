import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { BrainCircuit, CheckCircle2, FileSearch, Gauge, ShieldCheck, Sparkles } from "lucide-react";

const LoginScene = lazy(() =>
  import("./LoginScene").then((module) => ({ default: module.LoginScene })),
);

const FEATURES = [
  {
    icon: ShieldCheck,
    title: "Cách ly dữ liệu tuyệt đối",
    description: "RLS PostgreSQL theo tenant, kiểm tra Membership và Department ACL ở mọi truy vấn.",
  },
  {
    icon: FileSearch,
    title: "RAG có trích dẫn nguồn",
    description: "Hybrid Search FAISS mmap + FTS, hợp nhất RRF và nén ngữ cảnh 3 tầng trước khi gọi LLM.",
  },
  {
    icon: Gauge,
    title: "Hạn mức minh bạch",
    description: "Token bucket 30 RPM / 16.000 TPM theo từng Tenant, chặn sớm bằng HTTP 429 rõ ràng.",
  },
];

const METRICS = [
  { value: "30", unit: "RPM", label: "Token bucket" },
  { value: "16K", unit: "TPM", label: "Trần theo Tenant" },
  { value: "RLS", unit: "ON", label: "Fail-closed" },
  { value: "786", unit: "D", label: "FAISS / tenant" },
];

/** Lớp cảnh nền: poster CSS ngay lập tức, WebGL lazy-load sau khi xác định reduced-motion. */
function SceneLayer() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      setEnabled(true);
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = (): void => setEnabled(!query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {/* Poster dự phòng: luôn có, kể cả trước khi chunk WebGL tải xong hoặc khi tắt chuyển động. */}
      <div className="absolute inset-0 bg-[radial-gradient(72%_58%_at_16%_8%,rgba(45,212,238,0.22),transparent_62%),radial-gradient(58%_52%_at_6%_58%,rgba(124,92,255,0.24),transparent_66%),radial-gradient(62%_58%_at_78%_16%,rgba(59,130,246,0.18),transparent_70%)]" />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(5,7,15,0.2),rgba(5,7,15,0.65))]" />
      {enabled ? (
        <Suspense fallback={null}>
          <LoginScene enabled />
        </Suspense>
      ) : null}
    </div>
  );
}

/**
 * Khung xác thực toàn màn hình: cảnh nền Neural Lattice + panel thương hiệu + vùng form.
 * Form là DOM thuần (không canvas) nên keyboard/screen reader hoạt động bình thường.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="dark relative isolate min-h-[100dvh] overflow-hidden bg-[#05070f] text-white">
      <SceneLayer />
      {/* Lớp phủ tối dần sang phải để form luôn đạt tương phản AA trên nền cảnh. */}
      <div
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(108deg,rgba(5,7,15,0.18)_0%,rgba(5,7,15,0.5)_46%,rgba(5,7,15,0.9)_100%)]"
        aria-hidden="true"
      />
      <div className="grain pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative grid min-h-[100dvh] lg:grid-cols-[1.08fr_1fr]">
        {/* Panel thương hiệu: ẩn dưới lg để nhường chỗ cho form trên mobile. */}
        <section className="hidden flex-col justify-between gap-10 p-10 lg:flex xl:p-14">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-info via-primary to-brand2 shadow-[0_18px_40px_-18px_hsl(var(--primary)/0.9)]">
                <div
                  className="absolute inset-0 rounded-xl bg-primary/40 blur-lg"
                  aria-hidden="true"
                />
                <BrainCircuit className="relative h-5 w-5 text-white" />
              </div>
              <div>
                <p className="text-sm font-semibold tracking-tight">KnowledgeHub</p>
                <p className="text-[10px] uppercase tracking-[0.18em] text-white/55">
                  Enterprise AI Platform
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[10px] font-medium text-white/70 backdrop-blur-sm">
              <span className="h-1.5 w-1.5 animate-pulse-ring rounded-full bg-success" aria-hidden="true" />
              Hệ thống ổn định
            </span>
          </div>

          <div className="max-w-xl space-y-8">
            <div className="space-y-4">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.16em] text-white/65">
                <Sparkles className="h-3 w-3 text-info" aria-hidden="true" />
                Multi-Tenant RAG · Fail-Closed
              </span>
              <h1 className="text-balance text-[2.4rem] font-semibold leading-[1.08] tracking-[-0.03em] xl:text-[2.9rem]">
                Tri thức doanh nghiệp,
                <br />
                <span className="bg-gradient-to-r from-info via-brand2 to-primary bg-clip-text text-transparent">
                  trả lời có trích dẫn.
                </span>
              </h1>
              <p className="max-w-md text-sm leading-relaxed text-white/65">
                Nền tảng trợ lý AI đa khách thuê cho tài liệu nội bộ: tải lên, tìm kiếm lai và hỏi đáp
                RAG theo thời gian thực — trong ngân sách 1.0 GB RAM của GCP e2-micro.
              </p>
            </div>

            <div className="space-y-3.5">
              {FEATURES.map((feature) => (
                <div key={feature.title} className="flex gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] ring-1 ring-white/10">
                    <feature.icon className="h-4 w-4 text-info" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-white">{feature.title}</p>
                    <p className="max-w-sm text-[11px] leading-relaxed text-white/55">
                      {feature.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <dl className="grid grid-cols-4 gap-3">
              {METRICS.map((metric) => (
                <div
                  key={metric.label}
                  className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2.5 backdrop-blur-sm"
                >
                  <dd className="numeric flex items-baseline gap-1 text-lg font-semibold tracking-tight text-white">
                    {metric.value}
                    <span className="text-[9px] font-medium uppercase tracking-wider text-white/45">
                      {metric.unit}
                    </span>
                  </dd>
                  <dt className="mt-0.5 text-[10px] leading-tight text-white/45">{metric.label}</dt>
                </div>
              ))}
            </dl>
            <div className="flex items-center gap-3 text-[10px] text-white/35">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Zero Raw Storage
              </span>
              <span className="h-1 w-1 rounded-full bg-white/20" aria-hidden="true" />
              <span>Single PostgreSQL 16</span>
              <span className="h-1 w-1 rounded-full bg-white/20" aria-hidden="true" />
              <span>FAISS mmap per Tenant</span>
            </div>
          </div>
        </section>

        {/* Vùng form */}
        <section className="relative flex min-h-[100dvh] flex-col items-center justify-center px-5 py-10 sm:px-8">
          <div className="mb-7 flex items-center gap-2.5 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-info via-primary to-brand2 shadow-lg shadow-black/40">
              <BrainCircuit className="h-5 w-5 text-white" />
            </div>
            <div>
              <p className="text-sm font-semibold tracking-tight">KnowledgeHub</p>
              <p className="text-[10px] uppercase tracking-[0.16em] text-white/50">
                Enterprise AI Platform
              </p>
            </div>
          </div>

          <div className="w-full max-w-[440px] animate-fade-in">{children}</div>

          <p className="mt-6 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-[10px] leading-relaxed text-white/40">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            Phiên làm việc mã hóa TLS · Không lưu file gốc · Mọi truy vấn gắn Tenant Context
          </p>
        </section>
      </div>
    </div>
  );
}
