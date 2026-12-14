import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme, type ThemeMode } from "@/features/theme/theme-context";

const OPTIONS: Array<{ mode: ThemeMode; icon: LucideIcon; label: string }> = [
  { mode: "light", icon: Sun, label: "Giao diện sáng" },
  { mode: "dark", icon: Moon, label: "Giao diện tối" },
  { mode: "system", icon: Monitor, label: "Theo thiết bị" },
];

/** Nút chuyển nhanh sáng/tối cho topbar. */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      data-testid="theme-toggle"
      aria-label={resolved === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
      title={resolved === "dark" ? "Giao diện sáng" : "Giao diện tối"}
      className={cn(
        "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-hairline bg-card/60 text-muted-foreground",
        "transition-colors duration-150 hover:bg-accent hover:text-accent-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        className,
      )}
    >
      {resolved === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

/** Bộ chọn 3 trạng thái (sáng / tối / hệ thống) cho trang cài đặt. */
export function ThemeSegmented({ className }: { className?: string }) {
  const { mode, setMode } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label="Chế độ giao diện"
      className={cn("inline-flex items-center gap-1 rounded-lg border border-hairline bg-muted/60 p-1", className)}
    >
      {OPTIONS.map((option) => {
        const active = mode === option.mode;
        return (
          <button
            key={option.mode}
            type="button"
            role="radio"
            aria-checked={active}
            title={option.label}
            onClick={() => setMode(option.mode)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
              active
                ? "bg-elevated text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <option.icon className="h-3.5 w-3.5" />
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
