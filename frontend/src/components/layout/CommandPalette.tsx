import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Command,
  FileUp,
  LogOut,
  MoonStar,
  Plus,
  Search,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { useTheme } from "@/features/theme/theme-context";
import { NAV_SECTIONS } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { Kbd } from "@/components/ui/kbd";

interface CommandItem {
  id: string;
  label: string;
  group: string;
  icon: LucideIcon;
  hint?: string;
  keywords?: string;
  run: () => void;
}

/** Chuẩn hoá tiếng Việt để gõ không dấu vẫn tìm được ("tro ly" → "Trợ lý"). */
function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.userAgent);
}

export const OPEN_COMMAND_PALETTE_EVENT = "ekp:open-command-palette";

/** Mở palette từ bất kỳ đâu (Topbar, phím tắt toàn cục). */
export function openCommandPalette(): void {
  window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
}

/**
 * ⌘K / Ctrl+K — điều hướng và hành động nhanh, tự viết (không `cmdk`).
 * Hỗ trợ gõ không dấu, ↑/↓/Enter/Esc, focus trap và trả focus về nơi xuất phát.
 */
export function CommandPalette() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAdmin, isSuperuser, logout } = useAuth();
  const { resolved, toggle } = useTheme();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  const close = useCallback(() => setOpen(false), []);

  const items = useMemo<CommandItem[]>(() => {
    const navItems: CommandItem[] = NAV_SECTIONS.flatMap((section) =>
      section.items
        .filter((item) => (!item.adminOnly || isAdmin) && (!item.superuserOnly || isSuperuser))
        .map((item) => ({
          id: `nav:${item.to}`,
          label: item.label,
          group: "Điều hướng",
          icon: item.icon,
          hint: item.to,
          keywords: `${item.label} ${item.to}`,
          run: () => navigate(item.to),
        })),
    );

    const actions: CommandItem[] = [
      {
        id: "action:new-chat",
        label: "Cuộc trò chuyện mới",
        group: "Hành động",
        icon: Plus,
        hint: "/chat",
        keywords: "chat hoi dap rag new",
        run: () => navigate("/chat", { state: { newChat: Date.now() } }),
      },
      {
        id: "action:upload",
        label: "Tải tài liệu lên kho tri thức",
        group: "Hành động",
        icon: FileUp,
        hint: "PDF · DOCX · XLSX",
        keywords: "upload document tai lieu kho",
        run: () => navigate("/documents", { state: { openUpload: Date.now() } }),
      },
      {
        id: "action:search",
        label: "Tìm kiếm lai (FAISS + FTS)",
        group: "Hành động",
        icon: Search,
        hint: "/search",
        keywords: "search tim kiem hybrid rrf",
        run: () => navigate("/search"),
      },
      {
        id: "action:theme",
        label: resolved === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối",
        group: "Hành động",
        icon: resolved === "dark" ? Sun : MoonStar,
        hint: "Giao diện",
        keywords: "theme dark light giao dien sang toi",
        run: () => toggle(),
      },
      {
        id: "action:logout",
        label: "Đăng xuất khỏi phiên này",
        group: "Hành động",
        icon: LogOut,
        hint: "Bảo mật",
        keywords: "logout dang xuat thoat",
        run: () => void logout(),
      },
    ];

    return [...navItems, ...actions];
  }, [isAdmin, isSuperuser, navigate, logout, resolved, toggle]);

  const filtered = useMemo(() => {
    const needle = normalize(query);
    if (!needle) return items;
    const scored = items
      .map((item) => {
        const haystack = normalize(`${item.label} ${item.group} ${item.keywords ?? ""}`);
        const index = haystack.indexOf(needle);
        if (index < 0) return null;
        return { item, score: normalize(item.label).startsWith(needle) ? 0 : index + 1 };
      })
      .filter((entry): entry is { item: CommandItem; score: number } => entry !== null)
      .sort((a, b) => a.score - b.score);
    return scored.map((entry) => entry.item);
  }, [items, query]);

  const grouped = useMemo(() => {
    const groups: Array<{ title: string; entries: CommandItem[] }> = [];
    for (const item of filtered) {
      const existing = groups.find((group) => group.title === item.group);
      if (existing) existing.entries.push(item);
      else groups.push({ title: item.group, entries: [item] });
    }
    return groups;
  }, [filtered]);

  const flat = useMemo(() => grouped.flatMap((group) => group.entries), [grouped]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      previousFocus.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpenEvent = (): void => setOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent);
    };
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-command-index="${activeIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  if (!open) return null;

  const runAt = (index: number): void => {
    const item = flat[index];
    if (!item) return;
    setOpen(false);
    setQuery("");
    item.run();
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (flat.length === 0 ? 0 : (index + 1) % flat.length));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (flat.length === 0 ? 0 : (index - 1 + flat.length) % flat.length));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      runAt(activeIndex);
    }
  };

  let runningIndex = -1;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh] sm:pt-[16vh]">
      <div
        className="absolute inset-0 animate-fade-in bg-background/70 backdrop-blur-sm"
        onClick={close}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bảng lệnh nhanh"
        data-testid="command-palette"
        className="relative w-full max-w-xl animate-scale-in overflow-hidden rounded-2xl border border-hairline bg-popover text-popover-foreground shadow-pop"
      >
        <div className="flex items-center gap-2.5 border-b border-hairline px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Tìm trang, hành động hoặc gõ không dấu…"
            className="h-14 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            aria-label="Tìm lệnh"
            autoComplete="off"
            spellCheck={false}
          />
          <Kbd className="shrink-0">Esc</Kbd>
        </div>

        <div ref={listRef} className="scrollbar-thin max-h-[52vh] overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <p className="px-3 py-10 text-center text-xs text-muted-foreground">
              Không có kết quả cho “{query}”. Thử từ khoá khác hoặc điều hướng bằng menu bên trái.
            </p>
          ) : (
            grouped.map((group) => (
              <div key={group.title} className="mb-1.5">
                <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  {group.title}
                </p>
                {group.entries.map((item) => {
                  runningIndex += 1;
                  const index = runningIndex;
                  const active = index === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-command-index={index}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => runAt(index)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                        active ? "bg-accent text-accent-foreground" : "text-foreground/85",
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-hairline",
                          active ? "bg-elevated text-primary" : "bg-muted/60 text-muted-foreground",
                        )}
                      >
                        <item.icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                      {item.hint ? (
                        <span className="hidden shrink-0 font-mono text-[10px] text-muted-foreground sm:inline">
                          {item.hint}
                        </span>
                      ) : null}
                      <ArrowRight
                        className={cn(
                          "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-opacity",
                          active ? "opacity-100" : "opacity-0",
                        )}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-hairline bg-muted/30 px-4 py-2 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Command className="h-3 w-3" aria-hidden="true" />
            {isMac() ? "⌘K để mở" : "Ctrl+K để mở"} · ↑↓ chọn · Enter chạy
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>Esc</Kbd> đóng
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
