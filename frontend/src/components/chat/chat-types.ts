import type {
  AgentLoopState,
  ChatCitation,
  ChatMode,
  ChatStreamDone,
  CompressionStats,
  SearchResultItem,
} from "@/lib/types";

export type FeedbackRating = "THUMBS_UP" | "THUMBS_DOWN";
export type EntryStatus = "streaming" | "done" | "error" | "aborted";

export interface ConversationEntry {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Câu hỏi gốc (assistant) phục vụ gửi feedback. */
  query?: string;
  mode?: ChatMode;
  chunks?: SearchResultItem[];
  citations?: ChatCitation[];
  agentSteps?: AgentLoopState[];
  compression?: CompressionStats;
  done?: ChatStreamDone;
  status?: EntryStatus;
  error?: string;
  feedback?: FeedbackRating;
  startedAt?: number;
  firstTokenMs?: number | null;
}

export interface CitationTarget {
  documentId: string;
  childChunkId: string | null;
  heading: string | null;
}

export interface FeedbackVariables {
  entryId: string;
  query: string;
  answer: string;
  rating: FeedbackRating;
}
