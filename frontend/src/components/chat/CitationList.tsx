import type { ChatCitation } from "@/lib/types";
import type { CitationTarget } from "./chat-types";

interface CitationListProps {
  citations: ChatCitation[];
  onOpen: (target: CitationTarget) => void;
}

/** Danh sách trích dẫn: chip gọn, bấm để mở đúng đoạn trong tài liệu gốc. */
export function CitationList({ citations, onOpen }: CitationListProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        Trích dẫn
      </span>
      {citations.map((citation, index) => (
        <button
          key={`${citation.document_id}-${citation.child_chunk_id ?? citation.heading ?? index}`}
          type="button"
          title={`Mở ${citation.document_title}${citation.heading ? ` — ${citation.heading}` : ""}`}
          onClick={() =>
            onOpen({
              documentId: citation.document_id,
              childChunkId: citation.child_chunk_id ?? null,
              heading: citation.heading,
            })
          }
          className="inline-flex max-w-[300px] items-center gap-1.5 rounded-full border border-hairline bg-card px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[9px] font-semibold text-primary">
            {index + 1}
          </span>
          <span className="truncate">
            {citation.document_title}
            {citation.heading ? ` — ${citation.heading}` : ""}
          </span>
          <span className="shrink-0 font-mono">{citation.score.toFixed(3)}</span>
        </button>
      ))}
    </div>
  );
}
