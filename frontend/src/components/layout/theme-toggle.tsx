import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme } from "@/features/theme/theme-context";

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
