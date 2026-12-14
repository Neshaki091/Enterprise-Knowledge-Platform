import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type Side = "top" | "right" | "bottom" | "left";

const sideClasses: Record<Side, string> = {
  top: "bottom-full left-1/2 mb-2 -translate-x-1/2",
  right: "left-full top-1/2 ml-2 -translate-y-1/2",
  bottom: "top-full left-1/2 mt-2 -translate-x-1/2",
  left: "right-full top-1/2 mr-2 -translate-y-1/2",
};

interface TooltipProps {
  label: string;
  side?: Side;
  children: ReactNode;
  className?: string;
}

/**
 * Tooltip thuần CSS (không dependency): hiện sau 250ms khi hover/focus.
 * Dùng cho sidebar rail và các nút chỉ có icon.
 */
export function Tooltip({ label, side = "right", children, className }: TooltipProps) {
  return (
    <span className={cn("group/tip relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 w-max max-w-[220px] rounded-md border border-hairline bg-popover px-2 py-1",
          "text-[11px] font-medium text-popover-foreground shadow-pop",
          "opacity-0 transition-opacity duration-150 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100",
          "delay-300 group-hover/tip:delay-300",
          sideClasses[side],
        )}
      >
        {label}
      </span>
    </span>
  );
}
