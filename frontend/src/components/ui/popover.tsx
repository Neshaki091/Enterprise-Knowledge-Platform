import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PopoverProps {
  /** Render prop để gắn trạng thái mở vào nút kích hoạt. */
  trigger: (state: { open: boolean; toggle: () => void; id: string }) => ReactNode;
  /** Nội dung panel; `close` để đóng sau khi chọn mục. */
  children: (state: { close: () => void }) => ReactNode;
  align?: "start" | "end";
  className?: string;
  contentClassName?: string;
  role?: "menu" | "listbox" | "dialog";
}

/**
 * Dropdown gọn, không portal: đóng bằng click ngoài, Escape và khi đổi route.
 * Thay cho các khối overlay tự viết ở Topbar/TenantSwitcher.
 */
export function Popover({
  trigger,
  children,
  align = "end",
  className,
  contentClassName,
  role = "menu",
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      {trigger({ open, toggle: () => setOpen((value) => !value), id })}
      {open ? (
        <div
          id={id}
          role={role}
          className={cn(
            "absolute z-40 mt-2 animate-scale-in overflow-hidden rounded-xl border border-hairline bg-popover text-popover-foreground shadow-pop",
            align === "end" ? "right-0" : "left-0",
            contentClassName,
          )}
        >
          {children({ close: () => setOpen(false) })}
        </div>
      ) : null}
    </div>
  );
}
