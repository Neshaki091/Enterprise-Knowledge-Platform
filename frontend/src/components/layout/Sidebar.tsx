import { NavLink } from "react-router-dom";
import { BrainCircuit, Gauge, LogOut } from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { NAV_SECTIONS } from "@/lib/navigation";
import { roleLabel } from "@/lib/labels";
import { cn, initialsOf } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface SidebarProps {
  className?: string;
  onNavigate?: () => void;
  /** Rail 68px: chỉ icon + tooltip. Desktop do AppShell điều khiển. */
  collapsed?: boolean;
}

/** Thanh điều hướng dọc: logo, menu theo RBAC và thẻ người dùng hiện tại. */
export function Sidebar({ className, onNavigate, collapsed = false }: SidebarProps) {
  const { me, isAdmin, isSuperuser, logout } = useAuth();

  const visibleSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) => (!item.adminOnly || isAdmin) && (!item.superuserOnly || isSuperuser),
    ),
  })).filter((section) => section.items.length > 0);

  return (
    <aside
      className={cn(
        "flex h-full flex-col bg-sidebar text-sidebar-foreground transition-[width] duration-300 ease-out",
        className,
      )}
      data-testid="sidebar"
      data-collapsed={collapsed ? "true" : "false"}
    >
      <div
        className={cn(
          "flex h-16 shrink-0 items-center border-b border-sidebar-border",
          collapsed ? "justify-center px-2" : "gap-2.5 px-5",
        )}
      >
        <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-info via-primary to-brand2 shadow-lg shadow-black/40">
          <div className="absolute inset-0 rounded-lg bg-primary/40 blur-md" aria-hidden="true" />
          <BrainCircuit className="relative h-5 w-5 text-white" aria-hidden="true" />
        </div>
        {!collapsed ? (
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-white">KnowledgeHub</p>
            <p className="truncate text-[10px] uppercase tracking-[0.16em] text-sidebar-muted">
              Enterprise AI
            </p>
          </div>
        ) : null}
      </div>

      <nav className="scrollbar-thin flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-2.5 py-4">
        {visibleSections.map((section) => (
          <div key={section.title} className="space-y-1">
            {collapsed ? (
              <div className="mx-auto mb-2 h-px w-6 bg-sidebar-border" aria-hidden="true" />
            ) : (
              <p className="px-2.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-sidebar-muted/80">
                {section.title}
              </p>
            )}
            {section.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
                aria-label={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    "group relative flex items-center rounded-lg text-[13px] font-medium transition-colors duration-150",
                    collapsed ? "justify-center px-0 py-2.5" : "gap-2.5 px-2.5 py-2",
                    isActive
                      ? "bg-sidebar-accent text-white"
                      : "text-sidebar-foreground/80 hover:bg-white/5 hover:text-white",
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive ? (
                      <span
                        className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-primary"
                        aria-hidden="true"
                      />
                    ) : null}
                    <item.icon
                      className={cn(
                        "h-4 w-4 shrink-0 transition-colors",
                        isActive
                          ? "text-primary opacity-100"
                          : "opacity-70 group-hover:opacity-100",
                      )}
                      aria-hidden="true"
                    />
                    {!collapsed ? <span className="truncate">{item.label}</span> : null}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      {!collapsed ? (
        <div className="mx-2.5 mb-2 rounded-lg border border-sidebar-border bg-white/[0.03] p-2.5">
          <div className="flex items-center justify-between text-[9px] font-semibold uppercase tracking-[0.14em] text-sidebar-muted">
            <span>Trần hạn mức</span>
            <Gauge className="h-3 w-3" aria-hidden="true" />
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <div>
              <p className="numeric text-[11px] font-semibold text-white">30 RPM</p>
              <p className="text-[9px] text-sidebar-muted">chia sẻ tenant</p>
            </div>
            <div>
              <p className="numeric text-[11px] font-semibold text-white">16K TPM</p>
              <p className="text-[9px] text-sidebar-muted">token bucket</p>
            </div>
          </div>
        </div>
      ) : null}

      <div className={cn("border-t border-sidebar-border", collapsed ? "p-2" : "p-3")}>
        <div
          className={cn(
            "flex items-center rounded-lg bg-white/5",
            collapsed ? "flex-col gap-1.5 p-1.5" : "gap-2.5 p-2.5",
          )}
        >
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary to-brand2 text-[11px] font-semibold text-white"
            title={me?.email}
          >
            {initialsOf(me?.email)}
          </div>
          {!collapsed ? (
            <>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-white">{me?.email ?? "—"}</p>
                <p className="truncate text-[10px] text-sidebar-muted">{roleLabel(me?.role)}</p>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-sidebar-muted hover:bg-white/10 hover:text-white"
                title="Đăng xuất"
                aria-label="Đăng xuất"
                onClick={() => void logout()}
              >
                <LogOut className="h-3.5 w-3.5" />
              </Button>
            </>
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7 text-sidebar-muted hover:bg-white/10 hover:text-white"
              title="Đăng xuất"
              aria-label="Đăng xuất"
              onClick={() => void logout()}
            >
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
        {me?.is_superuser && !collapsed ? (
          <Badge variant="violet" className="mt-2 w-full justify-center">
            Platform Super-Admin
          </Badge>
        ) : null}
      </div>
    </aside>
  );
}
