import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { Link2, Plus, RefreshCw, Sparkles, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/features/auth/auth-context";
import { agentApi, chatApi, departmentApi, systemApi } from "@/lib/api";
import { ApiError, describeApiError, streamChat } from "@/lib/api-client";
import type {
  AdHocMCPServerLink,
  ChatAttachment,
  ChatEffort,
  ChatHistoryTurn,
  ChatMode,
  SearchResultItem,
} from "@/lib/types";
import { AssistantMessage } from "@/components/chat/AssistantMessage";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { ChatToolbar } from "@/components/chat/ChatToolbar";
import { AssistantAvatar } from "@/components/chat/chat-meta";
import type {
  CitationTarget,
  ConversationEntry,
  FeedbackRating,
  FeedbackVariables,
} from "@/components/chat/chat-types";
import { Alert } from "@/components/feedback/alert";
import { Spinner } from "@/components/feedback/spinner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DocumentDetailDialog } from "@/components/knowledge/document-detail-dialog";

const HISTORY_PAGE_SIZE = 20;

const EXAMPLE_QUESTIONS = [
  "Tóm tắt quy trình nghỉ phép của nhân viên",
  "Chính sách bảo mật dữ liệu khách hàng gồm những gì?",
  "Điều kiện bảo hành sản phẩm trong bao lâu?",
];

function createEntryId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const SESSION_STORAGE_PREFIX = "ekp.chat.session.";

/** UUID hợp lệ cho session_id backend; fallback cho trình duyệt cũ. */
function createSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0;
    const value = char === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function sessionStorageKey(tenantId: string, userId: string): string {
  return `${SESSION_STORAGE_PREFIX}${tenantId}.${userId}`;
}

function historyMode(raw: string | null): ChatMode {
  return raw === "real" || raw === "retrieval_only" ? raw : "hybrid";
}

/** Chuyển các lượt đã lưu thành cặp user/assistant để render lại sau khi reload. */
function historyToEntries(turns: ChatHistoryTurn[]): ConversationEntry[] {
  const result: ConversationEntry[] = [];
  for (const turn of [...turns].reverse()) {
    result.push({
      id: `${turn.id}-user`,
      role: "user",
      content: turn.query,
      status: "done",
    });

    const chunks = (turn.contexts ?? [])
      .map((raw) => {
        const context = raw as Record<string, unknown>;
        const text =
          typeof context.text === "string"
            ? context.text
            : typeof context.parent_content === "string"
              ? context.parent_content
              : typeof context.child_content === "string"
                ? context.child_content
                : "";
        return {
          child_chunk_id: typeof context.child_chunk_id === "string" ? context.child_chunk_id : "",
          parent_chunk_id: typeof context.parent_chunk_id === "string" ? context.parent_chunk_id : "",
          document_id: typeof context.document_id === "string" ? context.document_id : "",
          document_title: typeof context.document_title === "string" ? context.document_title : "",
          heading: typeof context.heading === "string" ? context.heading : null,
          child_content: text,
          parent_content: text,
          rrf_score: typeof context.rrf_score === "number" ? context.rrf_score : 0,
          dense_score: typeof context.dense_score === "number" ? context.dense_score : null,
          sparse_score: typeof context.sparse_score === "number" ? context.sparse_score : null,
        } satisfies SearchResultItem;
      })
      .filter((chunk) => chunk.child_chunk_id && chunk.document_id);

    const mode = historyMode(turn.mode);
    result.push({
      id: turn.id,
      role: "assistant",
      content: turn.answer,
      query: turn.query,
      mode,
      chunks: chunks.length > 0 ? chunks : undefined,
      citations: turn.citations ?? [],
      compression: {
        original_tokens: turn.input_tokens,
        compressed_tokens: turn.compressed_tokens,
        savings_percent: turn.compression_savings_percent,
        retained_chunks: chunks.length,
      },
      done: {
        type: "done",
        mode,
        tokens_saved_percent: turn.compression_savings_percent,
        retained_chunks: chunks.length,
        output_tokens: turn.output_tokens,
        session_id: turn.session_id,
      },
      status: "done",
      feedback: turn.feedback_rating ?? undefined,
      firstTokenMs: turn.ttfb_ms,
    });
  }
  return result;
}

/** Trang RAG Streaming Chat: chunks/citations hiển thị trước, token chảy sau, feedback và trích dẫn mở đúng đoạn. */
export function ChatPage() {
  const { me, isAdmin } = useAuth();
  const location = useLocation();
  const [entries, setEntries] = useState<ConversationEntry[]>([]);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<ChatMode>("hybrid");
  const [topK, setTopK] = useState("3");
  const [contextTokens, setContextTokens] = useState("550");
  const [departmentId, setDepartmentId] = useState("");
  const [target, setTarget] = useState<CitationTarget | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const [nextCursor, setNextCursor] = useState<{
    beforeCreatedAt: string;
    beforeId?: string;
  } | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentUploading, setAttachmentUploading] = useState(false);

  // Độ sâu tra cứu: 'fast' (1 bước RAG) vs 'high' (Agent Loop nhiều vòng).
  const [effort, setEffort] = useState<ChatEffort>("fast");
  const [showMcpPanel, setShowMcpPanel] = useState(false);
  const [adhocLinks, setAdhocLinks] = useState<AdHocMCPServerLink[]>([]);
  const [selectedSavedServerIds, setSelectedSavedServerIds] = useState<string[]>([]);
  const [linkName, setLinkName] = useState("github-mcp");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkToken, setLinkToken] = useState("");

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const forceScrollBottomRef = useRef(false);
  const prependAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const tenantId = me?.tenant_id;

  const departmentsQuery = useQuery({ queryKey: ["departments"], queryFn: departmentApi.list });
  const mcpServersQuery = useQuery({
    queryKey: ["agent", "mcp-servers"],
    queryFn: agentApi.listMcpServers,
  });
  const savedMcpServers = mcpServersQuery.data ?? [];
  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: systemApi.health,
    staleTime: 60_000,
    retry: false,
  });

  const departments = departmentsQuery.data ?? [];
  const health = healthQuery.data;
  const selectableDepartments = isAdmin
    ? departments
    : departments.filter((department) => department.id === me?.department_id);

  const isStreaming = entries.some((entry) => entry.status === "streaming");
  const lastEntry = entries.length > 0 ? entries[entries.length - 1] : undefined;
  const canRollback =
    !isStreaming && lastEntry?.role === "assistant" && lastEntry.status === "done";

  useEffect(() => {
    const handle = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(handle);
  }, []);

  const cooldownSeconds = cooldownUntil ? Math.max(0, Math.ceil((cooldownUntil - clock) / 1000)) : 0;

  useEffect(() => {
    if (cooldownUntil && cooldownSeconds === 0) setCooldownUntil(null);
  }, [cooldownUntil, cooldownSeconds]);

  // Đổi tenant/user phải dừng luồng đang chạy và xóa hội thoại cũ để tránh rò rỉ ngữ cảnh chéo Tenant.
  useEffect(() => {
    abortRef.current?.abort();
    setEntries([]);
    setTarget(null);
    setInput("");
    setCooldownUntil(null);
    setSessionId(null);
    setHistoryLoading(false);
    setHasMoreHistory(false);
    setLoadingOlderHistory(false);
    setNextCursor(null);
    forceScrollBottomRef.current = false;
    prependAnchorRef.current = null;
    setAttachments([]);
  }, [tenantId, me?.user_id]);

  // Mỗi cặp tenant/user có session riêng trong localStorage để reload vẫn nối đúng hội thoại.
  useEffect(() => {
    if (!tenantId || !me?.user_id) return;
    const key = sessionStorageKey(tenantId, me.user_id);
    let stored: string | null = window.localStorage.getItem(key);
    if (!stored || !isUuidLike(stored)) {
      stored = createSessionId();
      window.localStorage.setItem(key, stored);
    }
    setSessionId(stored);
  }, [tenantId, me?.user_id]);

  // Nạp lại 20 lượt gần nhất của phiên hiện tại (mở tab là cuộn thẳng tới tin mới nhất).
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    setHistoryLoading(true);
    chatApi
      .history(sessionId, HISTORY_PAGE_SIZE)
      .then((response) => {
        if (cancelled) return;
        const loaded = historyToEntries(response.turns ?? []);
        setHasMoreHistory(Boolean(response.has_more));
        setNextCursor(
          response.has_more && response.next_before_created_at
            ? {
                beforeCreatedAt: response.next_before_created_at,
                beforeId: response.next_before_id ?? undefined,
              }
            : null,
        );
        setEntries((current) => {
          if (current.length > 0) return current;
          forceScrollBottomRef.current = true;
          return loaded;
        });
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(describeApiError(error, "Không tải được lịch sử hội thoại."));
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const loadOlderHistory = async (): Promise<void> => {
    if (
      !sessionId ||
      !hasMoreHistory ||
      loadingOlderHistory ||
      historyLoading ||
      !nextCursor?.beforeCreatedAt
    ) {
      return;
    }
    setLoadingOlderHistory(true);
    try {
      const response = await chatApi.history(sessionId, HISTORY_PAGE_SIZE, nextCursor);
      const older = historyToEntries(response.turns ?? []);
      const container = scrollRef.current;
      if (container && older.length > 0) {
        prependAnchorRef.current = {
          scrollHeight: container.scrollHeight,
          scrollTop: container.scrollTop,
        };
      }
      setHasMoreHistory(Boolean(response.has_more));
      setNextCursor(
        response.has_more && response.next_before_created_at
          ? {
              beforeCreatedAt: response.next_before_created_at,
              beforeId: response.next_before_id ?? undefined,
            }
          : null,
      );
      if (older.length > 0) {
        setEntries((current) => {
          const existingIds = new Set(current.map((item) => item.id));
          const uniqueOlder = older.filter((item) => !existingIds.has(item.id));
          return [...uniqueOlder, ...current];
        });
      }
    } catch (error) {
      toast.error(describeApiError(error, "Không tải thêm được tin nhắn cũ."));
    } finally {
      setLoadingOlderHistory(false);
    }
  };

  // Nạp danh sách tài liệu đính kèm còn hạn của phiên (chỉ metadata, không nội dung).
  useEffect(() => {
    if (!sessionId) {
      setAttachments([]);
      return;
    }
    let cancelled = false;
    chatApi
      .attachments(sessionId)
      .then((response) => {
        if (!cancelled) setAttachments(response.attachments ?? []);
      })
      .catch(() => {
        if (!cancelled) setAttachments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const anchor = prependAnchorRef.current;
    if (anchor) {
      prependAnchorRef.current = null;
      container.scrollTop = container.scrollHeight - anchor.scrollHeight + anchor.scrollTop;
      return;
    }

    if (forceScrollBottomRef.current) {
      forceScrollBottomRef.current = false;
      container.scrollTop = container.scrollHeight;
      return;
    }

    const nearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight < 220;
    if (nearBottom) container.scrollTop = container.scrollHeight;
  }, [entries]);

  const updateEntry = (
    entryId: string,
    updater: (entry: ConversationEntry) => ConversationEntry,
  ): void => {
    setEntries((current) =>
      current.map((entry) => (entry.id === entryId ? updater(entry) : entry)),
    );
  };

  const feedbackMutation = useMutation({
    mutationFn: (variables: FeedbackVariables) =>
      chatApi.feedback({
        query: variables.query,
        answer: variables.answer,
        rating: variables.rating,
      }),
    onSuccess: (_response, variables) => {
      updateEntry(variables.entryId, (entry) => ({ ...entry, feedback: variables.rating }));
      toast.success("Đã ghi nhận đánh giá của bạn");
    },
    onError: (error) => {
      toast.error(describeApiError(error, "Không gửi được đánh giá"));
    },
  });

  const persistSession = (id: string): void => {
    if (!tenantId || !me?.user_id) return;
    try {
      window.localStorage.setItem(sessionStorageKey(tenantId, me.user_id), id);
    } catch {
      // localStorage bị chặn: vẫn dùng session trong bộ nhớ của tab hiện tại.
    }
  };

  const ensureSessionId = (): string => {
    if (sessionId) return sessionId;
    const next = createSessionId();
    setSessionId(next);
    persistSession(next);
    return next;
  };

  const uploadAttachment = async (file: File): Promise<void> => {
    if (!file || attachmentUploading) return;
    const activeSessionId = ensureSessionId();
    setAttachmentUploading(true);
    try {
      const attachment = await chatApi.uploadAttachment(activeSessionId, file);
      setAttachments((current) => [...current, attachment]);
      toast.success(`Đã đính kèm ${attachment.file_name} (${attachment.chunk_count} phân đoạn)`);
    } catch (error) {
      toast.error(describeApiError(error, "Không tải được tài liệu đính kèm."));
    } finally {
      setAttachmentUploading(false);
    }
  };

  const removeAttachment = async (attachmentId: string): Promise<void> => {
    if (attachmentUploading) return;
    try {
      await chatApi.deleteAttachment(attachmentId);
      setAttachments((current) => current.filter((item) => item.id !== attachmentId));
      toast.success("Đã xoá tài liệu đính kèm.");
    } catch (error) {
      toast.error(describeApiError(error, "Không xoá được tài liệu đính kèm."));
    }
  };

  const sendQuery = async (rawQuery: string): Promise<void> => {
    const trimmed = rawQuery.trim();
    if (trimmed.length < 2 || trimmed.length > 2000) return;
    if (abortRef.current || cooldownSeconds > 0 || attachmentUploading) return;

    const activeSessionId = ensureSessionId();

    const assistantId = createEntryId();
    const userEntry: ConversationEntry = {
      id: createEntryId(),
      role: "user",
      content: trimmed,
    };
    const assistantEntry: ConversationEntry = {
      id: assistantId,
      role: "assistant",
      content: "",
      query: trimmed,
      mode,
      status: "streaming",
      startedAt: performance.now(),
      firstTokenMs: null,
    };

    forceScrollBottomRef.current = true;
    setEntries((current) => [...current, userEntry, assistantEntry]);
    setInput("");

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChat(
        {
          query: trimmed,
          top_k: Number(topK),
          max_context_tokens: Number(contextTokens),
          department_id: departmentId || null,
          mode,
          effort,
          mcp_servers: adhocLinks,
          mcp_server_ids: selectedSavedServerIds,
          session_id: activeSessionId,
        },
        {
          onChunks: (chunks, stats) => {
            updateEntry(assistantId, (entry) => ({ ...entry, chunks, compression: stats }));
          },
          onCitations: (citations) => {
            updateEntry(assistantId, (entry) => ({ ...entry, citations }));
          },
          onAgentStep: (stepState) => {
            updateEntry(assistantId, (entry) => ({
              ...entry,
              agentSteps: [...(entry.agentSteps ?? []), stepState],
            }));
          },
          onToken: (token) => {
            updateEntry(assistantId, (entry) => ({
              ...entry,
              content: entry.content + token,
              firstTokenMs:
                entry.firstTokenMs ??
                Math.round(performance.now() - (entry.startedAt ?? performance.now())),
            }));
          },
          onDone: (done) => {
            if (done.session_id && done.session_id !== activeSessionId) {
              setSessionId(done.session_id);
              persistSession(done.session_id);
            }
            updateEntry(assistantId, (entry) => ({ ...entry, done, status: "done" }));
          },
          onAgentDone: (done) => {
            updateEntry(assistantId, (entry) => ({
              ...entry,
              content: entry.content || done.answer,
              status: "done",
            }));
          },
          onError: (message) => {
            updateEntry(assistantId, (entry) => ({ ...entry, status: "error", error: message }));
          },
        },
        controller.signal,
      );
      updateEntry(assistantId, (entry) =>
        entry.status === "streaming" ? { ...entry, status: "done" } : entry,
      );
    } catch (error) {
      if (controller.signal.aborted) {
        updateEntry(assistantId, (entry) => ({ ...entry, status: "aborted" }));
      } else {
        let message = describeApiError(error, "Không thể kết nối luồng trả lời.");
        if (error instanceof ApiError && error.status === 429) {
          const retryAfter = error.retryAfter && error.retryAfter > 0 ? error.retryAfter : 30;
          setCooldownUntil(Date.now() + retryAfter * 1000);
          message = `${message} Hạn mức 30 RPM / 16K TPM được chia sẻ theo Tenant.`;
        }
        updateEntry(assistantId, (entry) => ({ ...entry, status: "error", error: message }));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const resetConversation = (): void => {
    abortRef.current?.abort();
    const nextSession = createSessionId();
    persistSession(nextSession);
    setSessionId(nextSession);
    setEntries([]);
    setTarget(null);
    setCooldownUntil(null);
    setHistoryLoading(false);
    setHasMoreHistory(false);
    setLoadingOlderHistory(false);
    setNextCursor(null);
    forceScrollBottomRef.current = false;
    prependAnchorRef.current = null;
    setAttachments([]);
    setInput("");
  };

  const rollbackLastTurn = async (): Promise<void> => {
    if (!sessionId || !canRollback || rollingBack) return;
    setRollingBack(true);
    try {
      const result = await chatApi.rollback(sessionId);
      if (!result.deleted) {
        toast.info("Phiên này không còn lượt nào để hoàn tác.");
        return;
      }
      setEntries((current) => {
        const next = [...current];
        for (let index = next.length - 1; index >= 0; index -= 1) {
          if (next[index].role !== "assistant") continue;
          next.splice(index, 1);
          if (index > 0 && next[index - 1].role === "user") {
            next.splice(index - 1, 1);
          }
          break;
        }
        return next;
      });
      toast.success("Đã hoàn tác lượt hỏi-đáp cuối.");
    } catch (error) {
      toast.error(describeApiError(error, "Không thể hoàn tác lượt chat."));
    } finally {
      setRollingBack(false);
    }
  };

  // Nhận câu hỏi prefill / yêu cầu phiên mới từ Dashboard hoặc Command Palette.
  useEffect(() => {
    const state = location.state as
      | { prefill?: string; at?: number; newChat?: number }
      | null;
    if (!state) return;
    if (typeof state.newChat === "number") resetConversation();
    if (typeof state.prefill === "string" && state.prefill.trim().length > 0) {
      setInput(state.prefill.trim().slice(0, 2000));
    }
    window.history.replaceState({}, "");
    // resetConversation chỉ dùng setter nên an toàn khi phụ thuộc location.state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  const sendDisabled =
    input.trim().length < 2 || isStreaming || cooldownSeconds > 0 || attachmentUploading;

  const providerBadge = healthQuery.isError ? (
    <Badge variant="destructive">Không đọc được trạng thái LLM</Badge>
  ) : !health ? (
    <Badge variant="outline">Đang kiểm tra LLM…</Badge>
  ) : health.llm_real_configured ? (
    <Badge variant="success" dot>
      LLM thật sẵn sàng
    </Badge>
  ) : (
    <Badge variant="warning" dot>
      Mock grounded
    </Badge>
  );

  return (
    <div className="flex min-h-0 w-full flex-col" data-testid="chat-page">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-hairline bg-card/40 px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold tracking-tight">Trợ lý tri thức</h1>
          <p className="hidden truncate text-[11px] text-muted-foreground sm:block">
            Hỏi đáp RAG theo thời gian thực · Session memory dùng các lượt gần nhất · Hoàn tác xoá lượt
            cuối khỏi lịch sử
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void rollbackLastTurn()}
            disabled={!canRollback || rollingBack}
            title="Xoá lượt hỏi-đáp gần nhất khỏi phiên và session memory"
          >
            <Undo2 /> {rollingBack ? "Đang hoàn tác..." : "Hoàn tác lượt cuối"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={resetConversation}
            disabled={entries.length === 0 || attachmentUploading}
          >
            <RefreshCw /> Cuộc trò chuyện mới
          </Button>
        </div>
      </div>

      {health && !health.llm_real_configured ? (
        <div className="shrink-0 px-4 pt-2.5">
          <Alert variant="info" title="Backend chưa cấu hình khóa LLM">
            Chế độ <span className="font-medium">Hybrid</span> tự chuyển sang Mock grounded answer dựa
            trên ngữ cảnh truy xuất; chế độ <span className="font-medium">Real</span> sẽ báo lỗi 503 sau
            khi trả chunks. Cấu hình API key trên server (không nhập vào trình duyệt) để bật LLM thật.
          </Alert>
        </div>
      ) : null}

      {mode === "real" && health && !health.llm_real_configured ? (
        <div className="shrink-0 px-4 pt-2.5">
          <Alert variant="warning" title="Real LLM chưa khả dụng">
            Chế độ này bắt buộc cấu hình LLM_API_URL và GOOGLE_API_KEY/LLM_API_KEY ở backend. Luồng SSE
            vẫn trả chunks/citations trước khi phát sự kiện lỗi để bạn kiểm chứng.
          </Alert>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-hairline">
        <ChatToolbar
          mode={mode}
          onModeChange={setMode}
          topK={topK}
          onTopKChange={setTopK}
          contextTokens={contextTokens}
          onContextTokensChange={setContextTokens}
          departmentId={departmentId}
          onDepartmentChange={setDepartmentId}
          departments={selectableDepartments}
          effort={effort}
          onEffortChange={setEffort}
          isStreaming={isStreaming}
          mcpLinkCount={adhocLinks.length + selectedSavedServerIds.length}
          mcpOpen={showMcpPanel}
          onToggleMcp={() => setShowMcpPanel((previous) => !previous)}
          providerBadge={providerBadge}
        />

        {showMcpPanel ? (
          <div className="shrink-0 space-y-2 border-b border-hairline bg-primary/[0.04] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="flex items-center gap-1 font-medium text-primary">
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Gắn link MCP Server cho phiên Agent:
              </span>
              {savedMcpServers.map((server) => {
                const selected = selectedSavedServerIds.includes(server.id);
                return (
                  <button
                    key={server.id}
                    type="button"
                    className={
                      selected
                        ? "rounded-full border border-primary bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground"
                        : "rounded-full border border-hairline bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
                    }
                    onClick={() =>
                      setSelectedSavedServerIds((previous) =>
                        selected
                          ? previous.filter((id) => id !== server.id)
                          : [...previous, server.id],
                      )
                    }
                  >
                    {server.name}
                  </button>
                );
              })}
              {adhocLinks.map((link, index) => (
                <span
                  key={`${link.name}-${index}`}
                  className="inline-flex items-center gap-1 rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 text-[11px] font-medium text-success"
                >
                  {link.name} ({link.url})
                  <button
                    type="button"
                    aria-label={`Gỡ ${link.name}`}
                    onClick={() => setAdhocLinks((previous) => previous.filter((_, i) => i !== index))}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {savedMcpServers.length === 0 && adhocLinks.length === 0 ? (
                <span className="text-[10px] text-muted-foreground">
                  Chưa có MCP Server đã lưu — dán link bên dưới để dùng tạm.
                </span>
              ) : null}
            </div>
            <div className="grid gap-2 sm:grid-cols-[130px_1fr_170px_auto]">
              <Input
                className="h-8 text-xs font-mono"
                placeholder="tên-server"
                value={linkName}
                onChange={(event) => setLinkName(event.target.value)}
                aria-label="Tên MCP server"
              />
              <Input
                className="h-8 text-xs font-mono"
                placeholder="Dán link repo GitHub (https://github.com/owner/repo) hoặc URL MCP"
                value={linkUrl}
                onChange={(event) => setLinkUrl(event.target.value)}
                aria-label="URL MCP server"
              />
              <Input
                className="h-8 text-xs"
                type="password"
                placeholder="GitHub PAT / Bearer Token (trống nếu public)"
                value={linkToken}
                onChange={(event) => setLinkToken(event.target.value)}
                aria-label="Token MCP server"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!linkName.trim() || !linkUrl.trim()}
                onClick={() => {
                  setAdhocLinks((previous) => [
                    ...previous.filter((item) => item.name !== linkName.trim()),
                    {
                      name: linkName.trim(),
                      url: linkUrl.trim(),
                      auth_token: linkToken.trim() || null,
                    },
                  ]);
                  setLinkUrl("");
                  setLinkToken("");
                  toast.success(`Đã gắn tạm link MCP "${linkName.trim()}"`);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Gắn Link
              </Button>
            </div>
          </div>
        ) : null}

        <div
          ref={scrollRef}
          onScroll={(event) => {
            if (
              event.currentTarget.scrollTop < 72 &&
              hasMoreHistory &&
              !loadingOlderHistory &&
              !historyLoading &&
              !forceScrollBottomRef.current
            ) {
              void loadOlderHistory();
            }
          }}
          className="scrollbar-thin min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4 sm:px-4"
          aria-live="polite"
        >
          {hasMoreHistory && entries.length > 0 ? (
            <div className="flex justify-center pb-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadOlderHistory()}
                disabled={loadingOlderHistory}
                className="h-7 rounded-full border-hairline bg-card/70 px-3 text-[11px] text-muted-foreground hover:text-foreground"
              >
                {loadingOlderHistory ? (
                  <>
                    <Spinner /> Đang tải 20 lượt cũ hơn…
                  </>
                ) : (
                  "Xem 20 lượt cũ hơn"
                )}
              </Button>
            </div>
          ) : null}
          {historyLoading && entries.length === 0 ? (
            <div className="flex h-full min-h-[220px] items-center justify-center gap-2 text-xs text-muted-foreground">
              <Spinner /> Đang tải lịch sử hội thoại…
            </div>
          ) : entries.length === 0 ? (
            <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-6 py-6">
              <div className="flex flex-col items-center gap-3 text-center">
                <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-info via-primary to-brand2 shadow-glow">
                  <Sparkles className="h-5 w-5 text-white" aria-hidden="true" />
                </span>
                <h2 className="text-base font-semibold tracking-tight">
                  Bắt đầu cuộc trò chuyện với kho tri thức
                </h2>
                <p className="max-w-lg text-xs leading-relaxed text-muted-foreground">
                  Câu trả lời chỉ dựa trên tài liệu trong phạm vi được cấp quyền. Nếu ngữ cảnh không
                  đủ, trợ lý sẽ từ chối suy đoán thay vì bịa câu trả lời.
                </p>
              </div>
              <div className="grid w-full max-w-2xl gap-2 sm:grid-cols-3">
                {EXAMPLE_QUESTIONS.map((question) => (
                  <button
                    key={question}
                    type="button"
                    onClick={() => void sendQuery(question)}
                    className="group rounded-xl border border-hairline bg-card p-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-raise"
                  >
                    <span className="mb-1 flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      <Sparkles className="h-2.5 w-2.5 text-primary" aria-hidden="true" /> Gợi ý
                    </span>
                    <span className="block text-[11px] leading-relaxed text-foreground/85 group-hover:text-foreground">
                      {question}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            entries.map((entry) =>
              entry.role === "user" ? (
                <div key={entry.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm leading-relaxed text-primary-foreground shadow-sm">
                    {entry.content}
                  </div>
                </div>
              ) : (
                <div key={entry.id} className="flex gap-2.5 sm:gap-3">
                  <AssistantAvatar />
                  <AssistantMessage
                    entry={entry}
                    onOpenCitation={setTarget}
                    onFeedback={(rating: FeedbackRating) => {
                      if (!entry.query) return;
                      feedbackMutation.mutate({
                        entryId: entry.id,
                        query: entry.query,
                        answer: entry.content,
                        rating,
                      });
                    }}
                    feedbackPending={feedbackMutation.isPending}
                  />
                </div>
              ),
            )
          )}
        </div>

        <ChatComposer
          value={input}
          onChange={setInput}
          onSubmit={() => void sendQuery(input)}
          onStop={() => abortRef.current?.abort()}
          streaming={isStreaming}
          disabled={sendDisabled}
          cooldownSeconds={cooldownSeconds}
          attachments={attachments}
          attachmentUploading={attachmentUploading}
          onAttachClick={() => undefined}
          onFileSelected={(file) => void uploadAttachment(file)}
          onRemoveAttachment={(id) => void removeAttachment(id)}
        />
      </div>

      <DocumentDetailDialog
        open={Boolean(target)}
        onOpenChange={(open) => {
          if (!open) setTarget(null);
        }}
        documentId={target?.documentId ?? null}
        highlightChildChunkId={target?.childChunkId ?? null}
        highlightHeading={target?.heading ?? null}
      />
    </div>
  );
}
