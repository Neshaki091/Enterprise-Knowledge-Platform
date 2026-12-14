import type { ReactNode } from "react";
import { Link2, SlidersHorizontal } from "lucide-react";
import type { ChatEffort, ChatMode, DepartmentResponse } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";

const TOP_K_OPTIONS = [1, 2, 3, 5, 8, 10];
const CONTEXT_TOKEN_OPTIONS = [250, 400, 550, 800, 1200];

interface ChatToolbarProps {
  mode: ChatMode;
  onModeChange: (mode: ChatMode) => void;
  topK: string;
  onTopKChange: (value: string) => void;
  contextTokens: string;
  onContextTokensChange: (value: string) => void;
  departmentId: string;
  onDepartmentChange: (value: string) => void;
  departments: DepartmentResponse[];
  effort: ChatEffort;
  onEffortChange: (effort: ChatEffort) => void;
  isStreaming: boolean;
  mcpLinkCount: number;
  mcpOpen: boolean;
  onToggleMcp: () => void;
  providerBadge: ReactNode;
}

/** Thanh cấu hình gọn 1 hàng: chế độ, Top-K, trần ngữ cảnh, phòng ban, độ sâu và MCP. */
export function ChatToolbar({
  mode,
  onModeChange,
  topK,
  onTopKChange,
  contextTokens,
  onContextTokensChange,
  departmentId,
  onDepartmentChange,
  departments,
  effort,
  onEffortChange,
  isStreaming,
  mcpLinkCount,
  mcpOpen,
  onToggleMcp,
  providerBadge,
}: ChatToolbarProps) {
  return (
    <div className="flex shrink-0 flex-wrap items-end gap-x-2.5 gap-y-2 border-b border-hairline bg-muted/20 px-3 py-2.5">
      <div className="space-y-0.5">
        <Label htmlFor="chat-mode" className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
          Chế độ suy luận
        </Label>
        <Select
          id="chat-mode"
          className="h-8 w-[146px] text-xs"
          value={mode}
          onChange={(event) => onModeChange(event.target.value as ChatMode)}
          disabled={isStreaming}
        >
          <option value="hybrid">Hybrid (khuyến nghị)</option>
          <option value="retrieval_only">Chỉ truy xuất</option>
          <option value="real">Real LLM (bắt buộc)</option>
        </Select>
      </div>

      <div className="space-y-0.5">
        <Label htmlFor="chat-top-k" className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
          Top-K
        </Label>
        <Select
          id="chat-top-k"
          className="h-8 w-[94px] text-xs"
          value={topK}
          onChange={(event) => onTopKChange(event.target.value)}
          disabled={isStreaming}
        >
          {TOP_K_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {value} chunks
            </option>
          ))}
        </Select>
      </div>

      <div className="space-y-0.5">
        <Label htmlFor="chat-context" className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
          Trần ngữ cảnh
        </Label>
        <Select
          id="chat-context"
          className="h-8 w-[108px] text-xs"
          value={contextTokens}
          onChange={(event) => onContextTokensChange(event.target.value)}
          disabled={isStreaming}
        >
          {CONTEXT_TOKEN_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {value} tokens
            </option>
          ))}
        </Select>
      </div>

      <div className="space-y-0.5">
        <Label htmlFor="chat-department" className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
          Phòng ban
        </Label>
        <Select
          id="chat-department"
          className="h-8 w-[168px] text-xs"
          value={departmentId}
          onChange={(event) => onDepartmentChange(event.target.value)}
          disabled={isStreaming}
        >
          <option value="">Toàn bộ phạm vi được phép</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-1.5 pb-0.5">
        <span className="hidden items-center gap-1 text-[9px] uppercase tracking-[0.12em] text-muted-foreground lg:inline-flex">
          <SlidersHorizontal className="h-3 w-3" aria-hidden="true" /> Độ sâu
        </span>
        <Segmented<ChatEffort>
          value={effort}
          onChange={onEffortChange}
          ariaLabel="Độ sâu tra cứu"
          disabled={isStreaming}
          options={[
            {
              value: "fast",
              label: "Fast",
              title: "Fast: 1 bước RAG cho nội bộ (1 RPM), tối đa 2 bước khi gắn link MCP",
            },
            {
              value: "high",
              label: "High",
              title: "High: Agent Loop nhiều vòng (tối đa 5 bước) suy luận sâu đa nguồn MCP",
            },
          ]}
        />
        <Button
          type="button"
          size="sm"
          variant={mcpOpen || mcpLinkCount > 0 ? "secondary" : "outline"}
          disabled={isStreaming}
          onClick={onToggleMcp}
          title="Gắn link MCP Server ngoài để AI Agent tra cứu thêm nguồn"
        >
          <Link2 className="h-3.5 w-3.5" /> MCP ({mcpLinkCount})
        </Button>
        {providerBadge}
      </div>
    </div>
  );
}
