import { useQuery } from "@tanstack/react-query";
import { ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, ServerCog } from "lucide-react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/features/auth/auth-context";
import { systemApi } from "@/lib/api";
import { pageTitleFor } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { roleLabel } from "@/lib/labels";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Popover } from "@/components/ui/popover";
import { openCommandPalette } from "./CommandPalette";
import { TenantSwitcher } from "./TenantSwitcher";
import { ThemeToggle } from "./theme-toggle";

const IS_MAC =
  typeof navigator !== "undefined" && /mac|iphone|ipad|ipod/i.test(navigator.userAgent);

/** Chỉ báo sức khỏe API (CSDL + FAISS storage) tự làm mới mỗi 60 giây. */
function HealthIndicator() {
  const { data, isError } = useQuery({
    queryKey: ["system", "health"],
    queryFn: systemApi.health,
    refetchInterval: 60_000,
    retry: 1,
    staleTime: 30_000,
  });
  const healthy = !isError && data?.status === "healthy";
  return (
    <div
      className="hidden items-center gap-1.5 rounded-full border border-hairline bg-card/60 px-2.5 py-1 text-[10px] font-medium md:flex"
      title={
        data
          ? `CSDL: ${data.database} · FAISS: ${data.faiss_storage_ready ? "sẵn sàng" : "lỗi"} · API version v${data.version}`
          : "Chưa kết nối được API"
      }
      data-testid="health-indicator"
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          healthy ? "animate-pulse-ring bg-success" : "bg-danger",
        )}
        aria-hidden="true"
      />
      <span className={healthy ? "text-success" : "text-danger"}>
        {healthy ? "Hệ thống ổn định" : "Mất kết nối API"}
      </span>
    </div>
  );
}

interface TopbarProps {
  onOpenSidebar: () => void;
  onToggleCollapse: () => void;
  collapsed: boolean;
}

/** Thanh trên cùng: breadcrumb, ⌘K, trạng thái hệ thống, theme, tenant switcher và menu người dùng. */
export function Topbar({ onOpenSidebar, onToggleCollapse, collapsed }: TopbarProps) {
  const { me, logout } = useAuth();
  const location = useLocation();
  const title = pageTitleFor(location.pathname);

  return (
    <header className="glass sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b border-hairline px-3 sm:px-4 lg:px-5">
      <Button
        variant="ghost"
        size="icon-sm"
        className="lg:hidden"
        onClick={onOpenSidebar}
        aria-label="Mở menu điều hướng"
      >
        <Menu />
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        className="hidden lg:inline-flex"
        onClick={onToggleCollapse}
        aria-label={collapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"}
        title={collapsed ? "Mở rộng sidebar" : "Thu gọn sidebar"}
        data-testid="sidebar-toggle"
      >
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </Button>

      <div className="hidden min-w-0 shrink-0 sm:block">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <span>Workspace</span>
          <ChevronRight className="h-2.5 w-2.5" aria-hidden="true" />
          <span className="truncate text-foreground/70">{title}</span>
        </nav>
        <h2 className="truncate text-sm font-semibold leading-tight tracking-tight">{title}</h2>
      </div>

      <button
        type="button"
        onClick={openCommandPalette}
        className="group ml-1 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-hairline bg-card/50 px-2.5 text-xs text-muted-foreground transition-colors hover:border-primary/25 hover:bg-accent hover:text-accent-foreground sm:max-w-md"
        aria-label="Mở bảng lệnh nhanh"
        data-testid="command-trigger"
      >
        <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden truncate sm:inline">Tìm kiếm hoặc nhảy nhanh…</span>
        <span className="truncate sm:hidden">Tìm nhanh</span>
        <Kbd className="ml-auto hidden shrink-0 sm:inline-flex">{IS_MAC ? "⌘K" : "Ctrl K"}</Kbd>
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <HealthIndicator />
        <ThemeToggle className="hidden sm:inline-flex" />
        <TenantSwitcher />

        <Popover
          align="end"
          contentClassName="w-64"
          trigger={({ open, toggle, id }) => (
            <button
              type="button"
              onClick={toggle}
              className="rounded-full ring-2 ring-hairline transition-transform duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={id}
              aria-label="Mở menu người dùng"
            >
              <Avatar name={me?.email} />
            </button>
          )}
        >
          {({ close }) => (
            <div>
              <div className="border-b border-hairline px-4 py-3">
                <p className="truncate text-xs font-medium">{me?.email}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {roleLabel(me?.role)} ·{" "}
                  {me?.is_superuser ? "Platform Super-Admin" : "Tenant Workspace"}
                </p>
              </div>
              <div className="p-1.5">
                <div className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[11px] text-muted-foreground">
                  <ServerCog className="h-3.5 w-3.5" aria-hidden="true" />
                  Tenant: {me?.tenant_id.slice(0, 8)}…
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    void logout();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-danger transition-colors hover:bg-danger/10"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Đăng xuất khỏi phiên này
                </button>
              </div>
            </div>
          )}
        </Popover>
      </div>
    </header>
  );
}
