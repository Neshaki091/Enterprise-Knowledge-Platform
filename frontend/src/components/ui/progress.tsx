import { cn } from "@/lib/utils";

interface ProgressProps {
  value: number;
  className?: string;
  indicatorClassName?: string;
  label?: string;
}

/** Thanh tiến trình với ngưỡng màu cảnh báo (xanh < 70%, hổ phách < 90%, đỏ ≥ 90%). */
export function Progress({ value, className, indicatorClassName, label }: ProgressProps) {
  const clamped = Math.min(100, Math.max(0, value));
  const tone =
    indicatorClassName ??
    (clamped >= 90 ? "bg-danger" : clamped >= 70 ? "bg-warning" : "bg-success");
  return (
    <div
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? "Tiến trình"}
    >
      <div
        className={cn("h-full rounded-full transition-all duration-500 ease-out", tone)}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
