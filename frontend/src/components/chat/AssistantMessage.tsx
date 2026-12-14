import { FileText, Paperclip, ThumbsDown, ThumbsUp, Timer } from "lucide-react";
import { formatNumber } from "@/lib/utils";
import { MarkdownContent } from "@/components/knowledge/markdown-content";
import { Alert } from "@/components/feedback/alert";
import { Spinner } from "@/components/feedback/spinner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AgentTrace } from "./AgentTrace";
import { CitationList } from "./CitationList";
import { RetrievedContext } from "./RetrievedContext";
import { MODE_LABELS, StreamingDots } from "./chat-meta";
import type { CitationTarget, ConversationEntry, FeedbackRating } from "./chat-types";

interface AssistantMessageProps {
  entry: ConversationEntry;
  onOpenCitation: (target: CitationTarget) => void;
  onFeedback: (rating: FeedbackRating) => void;
  feedbackPending: boolean;
}

/** Câu trả lời của trợ lý: agent trace → ngữ cảnh → markdown → trích dẫn → feedback. */
export function AssistantMessage({
  entry,
  onOpenCitation,
  onFeedback,
  feedbackPending,
}: AssistantMessageProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {entry.agentSteps && entry.agentSteps.length > 0 ? (
        <AgentTrace steps={entry.agentSteps} />
      ) : null}

      {entry.chunks && entry.chunks.length > 0 ? (
        <RetrievedContext
          chunks={entry.chunks}
          compression={entry.compression}
          done={entry.done}
          onOpen={onOpenCitation}
        />
      ) : null}

      <div className="rounded-xl rounded-tl-sm border border-hairline bg-card px-4 py-3 text-sm shadow-sm">
        {entry.content ? (
          <MarkdownContent content={entry.content} />
        ) : entry.status === "streaming" ? (
          <StreamingDots
            label={
              entry.chunks
                ? "Đã có ngữ cảnh, đang chờ LLM sinh token đầu tiên…"
                : "Đang truy xuất FAISS + FTS và lọc ngữ cảnh 3 tầng…"
            }
          />
        ) : entry.status === "done" && entry.mode === "retrieval_only" ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Chế độ chỉ truy xuất không gọi mô hình sinh. Hãy đọc các phân đoạn ngữ cảnh phía trên hoặc
            mở tài liệu gốc để kiểm chứng.
          </p>
        ) : entry.status === "done" ? (
          <p className="text-xs text-muted-foreground">Mô hình không trả về nội dung.</p>
        ) : null}

        {entry.status === "streaming" && entry.content ? (
          <div className="mt-2 flex items-center gap-2 text-[10px] text-muted-foreground">
            <Spinner className="h-3 w-3" /> Đang sinh câu trả lời…
            <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-blink rounded-sm bg-primary/70" aria-hidden="true" />
          </div>
        ) : null}

        {entry.error ? (
          <Alert variant="destructive" title="Không thể hoàn tất câu trả lời" className="mt-3">
            {entry.error}
          </Alert>
        ) : null}

        {entry.status === "aborted" ? (
          <Alert variant="info" title="Đã dừng phản hồi" className="mt-3">
            Bạn đã dừng luồng stream. Phần nội dung đã nhận vẫn được giữ nguyên.
          </Alert>
        ) : null}
      </div>

      {entry.citations && entry.citations.length > 0 ? (
        <CitationList citations={entry.citations} onOpen={onOpenCitation} />
      ) : null}

      {entry.done?.attachment_sources && entry.done.attachment_sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            Nguồn đính kèm
          </span>
          {entry.done.attachment_sources.map((source) => (
            <span
              key={`${source.attachment_id}-${source.chunk_id}`}
              className="inline-flex max-w-[300px] items-center gap-1.5 rounded-full border border-dashed border-hairline bg-card px-2 py-1 text-[10px] text-muted-foreground"
              title="Tài liệu riêng của phiên chat; người khác không truy cập được."
            >
              <Paperclip className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">{source.file_name}</span>
              <span className="shrink-0 font-mono">{source.score.toFixed(3)}</span>
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
        <Badge variant="outline">{MODE_LABELS[entry.mode ?? "hybrid"]}</Badge>
        {typeof entry.firstTokenMs === "number" ? (
          <span className="inline-flex items-center gap-1">
            <Timer className="h-3 w-3" aria-hidden="true" /> Token đầu {formatNumber(entry.firstTokenMs)} ms
          </span>
        ) : null}
        {entry.done ? <span>≈{formatNumber(entry.done.output_tokens)} output tokens</span> : null}
        {entry.status === "error" ? (
          <span className="inline-flex items-center gap-1 text-danger">
            <FileText className="h-3 w-3" aria-hidden="true" /> Luồng bị gián đoạn
          </span>
        ) : null}

        {entry.status === "done" && entry.content.trim() && entry.query ? (
          <span className="ml-auto flex items-center gap-1">
            <span className="hidden sm:inline">Hữu ích?</span>
            <Button
              variant={entry.feedback === "THUMBS_UP" ? "secondary" : "ghost"}
              size="icon"
              className="h-7 w-7"
              aria-label="Đánh giá hữu ích"
              aria-pressed={entry.feedback === "THUMBS_UP"}
              disabled={feedbackPending || Boolean(entry.feedback)}
              onClick={() => onFeedback("THUMBS_UP")}
            >
              <ThumbsUp
                className={
                  entry.feedback === "THUMBS_UP" ? "h-3.5 w-3.5 text-success" : "h-3.5 w-3.5"
                }
              />
            </Button>
            <Button
              variant={entry.feedback === "THUMBS_DOWN" ? "secondary" : "ghost"}
              size="icon"
              className="h-7 w-7"
              aria-label="Đánh giá chưa hữu ích"
              aria-pressed={entry.feedback === "THUMBS_DOWN"}
              disabled={feedbackPending || Boolean(entry.feedback)}
              onClick={() => onFeedback("THUMBS_DOWN")}
            >
              <ThumbsDown
                className={
                  entry.feedback === "THUMBS_DOWN" ? "h-3.5 w-3.5 text-danger" : "h-3.5 w-3.5"
                }
              />
            </Button>
          </span>
        ) : null}
      </div>
    </div>
  );
}
