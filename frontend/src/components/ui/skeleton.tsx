import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Khối chờ có shimmer; dùng thay cho `animate-pulse` để giữ nhịp chuyển động thống nhất. */
function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("shimmer rounded-lg bg-muted/70", className)} {...props} />;
}

export { Skeleton };
