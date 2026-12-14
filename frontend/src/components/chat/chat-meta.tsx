import { Sparkles } from "lucide-react";
import { formatNumber } from "@/lib/utils";
import type { ChatMode, ChatStreamDone, CompressionStats } from "@/lib/types";
import { Badge } from "@/components/ui/badge";

export const MODE_LABELS: Record<ChatMode, string> = {
  hybrid: "Hybrid",
  real: "Real LLM",
  retrieval_only: "Chỉ truy xuất",
};

/** Hiển thị thống kê nén ngữ cảnh 3 tầng do backend trả về trong sự kiện chunks/done. */
export function CompressionSummary({
  stats,
  done,
}: {
  stats?: CompressionStats;
  done?: ChatStreamDone;
}) {
  if (!stats) return null;
  const savingsRaw = done?.tokens_saved_percent ?? stats.savings_percent;
  const savings = typeof savingsRaw === "number" ? savingsRaw : null;
  const original = typeof stats.original_tokens === "number" ? stats.original_tokens : null;
  const compressed = typeof stats.compressed_tokens === "number" ? stats.compressed_tokens : null;
  const retainedRaw = done?.retained_chunks ?? stats.retained_chunks;
  const retained = typeof retainedRaw === "number" ? retainedRaw : null;
  const promptTokens = typeof stats.prompt_input_tokens === "number" ? stats.prompt_input_tokens : null;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {savings !== null ? (
        <Badge
          variant="success"
          className="font-mono"
          title="Tỷ lệ token tiết kiệm sau Dynamic Threshold ➔ Dedup ➔ Sentence Compression"
        >
          nén {savings.toFixed(1)}%
        </Badge>
      ) : null}
      {original !== null && compressed !== null ? (
        <Badge variant="outline" className="font-mono">
          {formatNumber(original)} → {formatNumber(compressed)} tok
        </Badge>
      ) : null}
      {retained !== null ? <Badge variant="secondary">{retained} chunks</Badge> : null}
      {promptTokens !== null ? (
        <Badge variant="info" className="font-mono">
          prompt {formatNumber(promptTokens)} tok
        </Badge>
      ) : null}
    </div>
  );
}

/** Chấm nhấp nháy khi chờ token đầu tiên từ LLM. */
export function StreamingDots({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground" role="status">
      <span className="flex items-center gap-1">
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/70" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/70 [animation-delay:120ms]" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/70 [animation-delay:240ms]" />
      </span>
      {label}
    </span>
  );
}

/** Avatar của trợ lý, dùng chung ở empty state và từng câu trả lời. */
export function AssistantAvatar({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <span
      className={
        size === "sm"
          ? "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-info via-primary to-brand2 text-primary-foreground shadow-sm"
          : "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-info via-primary to-brand2 text-primary-foreground shadow-sm"
      }
      aria-hidden="true"
    >
      <Sparkles className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
    </span>
  );
}
