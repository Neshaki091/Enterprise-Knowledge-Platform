import { useEffect, useRef, type KeyboardEvent } from "react";
import { CircleStop, Paperclip, Send, X } from "lucide-react";
import type { ChatAttachment } from "@/lib/types";
import { Alert } from "@/components/feedback/alert";
import { Spinner } from "@/components/feedback/spinner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  streaming: boolean;
  disabled: boolean;
  cooldownSeconds: number;
  attachments: ChatAttachment[];
  attachmentUploading: boolean;
  onAttachClick: () => void;
  onFileSelected: (file: File) => void;
  onRemoveAttachment: (id: string) => void;
}

/** Ô soạn câu hỏi: auto-grow 1→6 dòng, Enter gửi, Shift+Enter xuống dòng, Esc dừng stream. */
export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  streaming,
  disabled,
  cooldownSeconds,
  attachments,
  attachmentUploading,
  onAttachClick,
  onFileSelected,
  onRemoveAttachment,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 168)}px`;
  }, [value]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!disabled && !streaming) onSubmit();
      return;
    }
    if (event.key === "Escape" && streaming) {
      event.preventDefault();
      onStop();
    }
  };

  return (
    <div className="shrink-0 border-t border-hairline bg-card/70 p-3">
      {cooldownSeconds > 0 ? (
        <Alert variant="warning" title="Tạm thời chạm hạn mức" className="mb-2">
          Tenant đã dùng hết 30 RPM / 16K TPM. Vui lòng chờ{" "}
          <span className="font-mono font-semibold">{cooldownSeconds}s</span> rồi gửi lại.
        </Alert>
      ) : null}

      {attachments.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            Đính kèm riêng
          </span>
          {attachments.map((attachment) => (
            <span
              key={attachment.id}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-hairline bg-muted/40 px-2.5 py-1 text-[10px]"
              title={`Chỉ bạn thấy file này. Tự hết hạn lúc ${new Date(attachment.expires_at).toLocaleString()}.`}
            >
              <Paperclip className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
              <span className="max-w-[220px] truncate font-medium">{attachment.file_name}</span>
              <span className="shrink-0 text-muted-foreground">{attachment.chunk_count} đoạn</span>
              <button
                type="button"
                className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                aria-label={`Xoá ${attachment.file_name}`}
                disabled={attachmentUploading}
                onClick={() => onRemoveAttachment(attachment.id)}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.md,.csv"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFileSelected(file);
          event.target.value = "";
        }}
      />

      <div className="rounded-xl border border-hairline bg-card shadow-card transition-[border-color,box-shadow] focus-within:border-primary/40 focus-within:shadow-glow">
        <Textarea
          ref={textareaRef}
          rows={1}
          className="max-h-[168px] min-h-[52px] resize-none border-0 bg-transparent px-3.5 pt-3 pb-1 text-sm shadow-none focus-visible:border-0 focus-visible:ring-0"
          placeholder="Đặt câu hỏi về tài liệu doanh nghiệp (2–2000 ký tự)…"
          value={value}
          maxLength={2000}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Câu hỏi cho trợ lý tri thức"
        />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <div className="flex min-w-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              className="h-8 w-8"
              title="Đính kèm tài liệu riêng cho phiên chat (chỉ bạn thấy, tự hết hạn)"
              aria-label="Đính kèm tài liệu"
              disabled={streaming || attachmentUploading}
              onClick={() => {
                onAttachClick();
                fileInputRef.current?.click();
              }}
            >
              {attachmentUploading ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <Paperclip className="h-3.5 w-3.5" />
              )}
            </Button>
            <span className="hidden truncate text-[10px] text-muted-foreground sm:inline">
              Enter gửi · Shift+Enter xuống dòng{streaming ? " · Esc dừng" : ""}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              className={
                value.length > 1600
                  ? "text-[10px] font-medium tabular-nums text-warning"
                  : "text-[10px] tabular-nums text-muted-foreground"
              }
            >
              {value.length}/2000
            </span>
            {streaming ? (
              <Button variant="destructive" size="sm" onClick={onStop}>
                <CircleStop /> Dừng
              </Button>
            ) : (
              <Button size="sm" onClick={onSubmit} disabled={disabled}>
                <Send /> Gửi
              </Button>
            )}
          </div>
        </div>
      </div>

      <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
        Mỗi câu trả lời chịu kiểm soát hạn mức Tenant và chỉ dùng tài liệu trong phạm vi ACL. File đính
        kèm thuộc riêng phiên của bạn, không vào kho tri thức chung và tự hết hạn.
      </p>
    </div>
  );
}
