import { Bot } from "lucide-react";
import type { AgentLoopState } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

function statusTone(status: string): "success" | "warning" | "destructive" | "info" {
  const normalized = status.toLowerCase();
  if (normalized.includes("error") || normalized.includes("fail") || normalized.includes("deny")) {
    return "destructive";
  }
  if (normalized.includes("done") || normalized.includes("complete") || normalized.includes("ok")) {
    return "success";
  }
  if (normalized.includes("wait") || normalized.includes("pending")) return "warning";
  return "info";
}

function dotTone(status: string): string {
  switch (statusTone(status)) {
    case "success":
      return "bg-success";
    case "warning":
      return "bg-warning";
    case "destructive":
      return "bg-danger";
    default:
      return "bg-info";
  }
}

/** Dấu vết suy luận của AI Agent: timeline dọc, mặc định thu gọn phần chi tiết thô. */
export function AgentTrace({ steps }: { steps: AgentLoopState[] }) {
  const last = steps[steps.length - 1];
  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-muted/20">
      <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
          Vòng lặp AI Agent ({steps.length} sự kiện)
        </p>
        {last ? (
          <Badge variant={statusTone(last.status)} className="font-mono text-[10px]">
            {last.status}
          </Badge>
        ) : null}
      </div>
      <ol className="scrollbar-thin max-h-60 space-y-1.5 overflow-y-auto p-2.5">
        {steps.map((step, index) => (
          <li key={`${step.step}-${index}`} className="relative pl-6">
            {index < steps.length - 1 ? (
              <span
                className="absolute left-[7px] top-4 h-[calc(100%+2px)] w-px bg-hairline"
                aria-hidden="true"
              />
            ) : null}
            <span
              className={cn(
                "absolute left-0 top-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full ring-2 ring-card",
                dotTone(step.status),
              )}
              aria-hidden="true"
            />
            <details className="group rounded-lg border border-hairline bg-card/60 px-2.5 py-1.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[11px] font-medium">
                  Bước {step.step}
                  <span className="text-muted-foreground"> · {step.task}</span>
                </span>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {step.tool_list.length} tools
                </span>
              </summary>
              <div className="mt-1.5 space-y-1 border-t border-hairline pt-1.5 font-mono text-[10px] leading-relaxed text-muted-foreground">
                <p>
                  <span className="text-foreground/70">plan:</span> {step.plan.join(" → ")}
                </p>
                <p>
                  <span className="text-foreground/70">tools:</span>{" "}
                  {step.tool_list.map((tool) => `${tool.server ?? "mcp"}:${tool.name}`).join(", ") || "—"}
                </p>
                {step.pretask_result ? (
                  <p className="whitespace-pre-wrap break-words rounded bg-muted/50 p-1.5">
                    <span className="text-foreground/70">pretask_result:</span>{" "}
                    {step.pretask_result.slice(0, 400)}
                  </p>
                ) : null}
              </div>
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}
