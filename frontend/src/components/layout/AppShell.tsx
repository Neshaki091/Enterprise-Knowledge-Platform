import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Outlet, useLocation } from "react-router-dom";
import { X } from "lucide-react";
import { ErrorBoundary } from "@/components/feedback/error-boundary";
import { Button } from "@/components/ui/button";
import { systemApi } from "@/lib/api";
import { pageTitleFor } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./CommandPalette";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";

const SIDEBAR_STORAGE_KEY = "ekp.ui.sidebar";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "collapsed";
  } catch {
    return false;
  }
}

/** Khung ứng dụng: sidebar rail desktop, drawer mobile, topbar glass và vùng nội dung cuộn độc lập. */
export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const location = useLocation();
  const isChat = location.pathname.startsWith("/chat");

  const versionQuery = useQuery({
    queryKey: ["system", "version"],
    queryFn: systemApi.version,
    staleTime: Infinity,
    retry: 1,
  });
  const apiVersion = versionQuery.data
    ? `v${versionQuery.data.version}`
    : versionQuery.isError
      ? "không khả dụng"
      : "đang tải…";

  const toggleCollapsed = (): void => {
    setCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "collapsed" : "expanded");
      } catch {
        // Không lưu được vẫn đổi trong phiên hiện tại.
      }
      return next;
    });
  };

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.title = `${pageTitleFor(location.pathname)} · KnowledgeHub`;
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-background">
      <Sidebar
        collapsed={collapsed}
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden lg:flex",
          collapsed ? "w-[68px]" : "w-64",
        )}
      />

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 animate-fade-in bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute inset-y-0 left-0 w-64 animate-slide-in shadow-pop">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileOpen(false)}
              className="absolute right-2 top-3 h-8 w-8 text-sidebar-muted hover:bg-white/10 hover:text-white"
              aria-label="Đóng menu"
            >
              <X />
            </Button>
          </div>
        </div>
      ) : null}

      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col transition-[padding-left] duration-300 ease-out",
          collapsed ? "lg:pl-[68px]" : "lg:pl-64",
        )}
      >
        <Topbar
          onOpenSidebar={() => setMobileOpen(true)}
          onToggleCollapse={toggleCollapsed}
          collapsed={collapsed}
        />

        <main
          className={cn(
            "min-h-0 flex-1",
            isChat ? "overflow-hidden" : "overflow-y-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
          )}
        >
          <div
            key={location.pathname}
            className={cn(
              "mx-auto w-full animate-page-enter",
              isChat ? "flex h-full max-w-none" : "max-w-[1400px]",
            )}
            data-testid="page-content"
          >
            <ErrorBoundary>
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>

        <footer className="shrink-0 border-t border-hairline px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground/80">
            <span title={versionQuery.data?.service}>
              Enterprise AI Knowledge Platform · API version {apiVersion}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="hidden sm:inline">Multi-Tenant · PostgreSQL 16 RLS · FAISS mmap · 1.0 GB RAM budget</span>
              <span className="sm:hidden">RLS · FAISS mmap</span>
            </span>
          </div>
        </footer>
      </div>

      <CommandPalette />
    </div>
  );
}
