import { Layers } from "lucide-react";
import type { ChatStreamDone, CompressionStats, SearchResultItem } from "@/lib/types";
import { CompressionSummary } from "./chat-meta";
import type { CitationTarget } from "./chat-types";

interface RetrievedContextProps {
  chunks: SearchResultItem[];
  compression?: CompressionStats;
  done?: ChatStreamDone;
  onOpen: (target: CitationTarget) => void;
}

/** Ngữ cảnh đã truy xuất: danh sách gọn, mỗi dòng mở đúng chunk trong tài liệu. */
export function RetrievedContext({ chunks, compression, done, onOpen }: RetrievedContextProps) {
  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-muted/20">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <p className="flex items-center gap-1.5 text-[11px] font-medium">
          <Layers className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          Ngữ cảnh đã truy xuất ({chunks.length} chunks)
        </p>
        <CompressionSummary stats={compression} done={done} />
      </div>
      <ol className="scrollbar-thin max-h-44 divide-y divide-hairline overflow-y-auto">
        {chunks.map((chunk, index) => (
          <li key={chunk.child_chunk_id}>
            <button
              type="button"
              className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:bg-accent/60"
              onClick={() =>
                onOpen({
                  documentId: chunk.document_id,
                  childChunkId: chunk.child_chunk_id,
                  heading: chunk.heading,
                })
              }
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[9px] font-semibold text-primary">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-medium">
                  {chunk.document_title}
                  {chunk.heading ? ` — ${chunk.heading}` : ""}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground">
                  {chunk.child_content}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {chunk.rrf_score.toFixed(3)}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
