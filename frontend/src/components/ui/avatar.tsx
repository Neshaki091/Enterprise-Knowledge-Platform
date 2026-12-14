import { cn, initialsOf } from "@/lib/utils";

const GRADIENTS = [
  "from-primary to-brand2",
  "from-info to-primary",
  "from-brand2 to-info",
  "from-primary to-chart-3",
];

/** Băm chuỗi thành chỉ số ổn định để mỗi người dùng có gradient cố định. */
function gradientFor(seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) % 9973;
  }
  return GRADIENTS[hash % GRADIENTS.length];
}

interface AvatarProps {
  name?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const sizeClasses = {
  sm: "h-7 w-7 text-[10px]",
  md: "h-9 w-9 text-[11px]",
  lg: "h-11 w-11 text-xs",
} as const;

/** Avatar chữ cái đầu, không cần tải ảnh (tiết kiệm CSP img-src và băng thông). */
export function Avatar({ name, size = "md", className }: AvatarProps) {
  const seed = name ?? "user";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white ring-1 ring-white/15",
        gradientFor(seed),
        sizeClasses[size],
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
