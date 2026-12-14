import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Phím tắt hiển thị trong palette/tooltip, ví dụ ⌘K. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-[20px] items-center justify-center rounded border border-hairline bg-muted/70 px-1 font-mono text-[10px] font-medium text-muted-foreground",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
