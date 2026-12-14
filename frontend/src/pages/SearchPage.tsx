import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  CornerDownLeft,
  FileText,
  Gauge,
  Layers,
  Search,
  SlidersHorizontal,
  Sparkles,
  Target,
} from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { departmentApi, searchApi } from "@/lib/api";
import { describeApiError } from "@/lib/api-client";
import { cn, formatNumber } from "@/lib/utils";
import type { SearchResultItem } from "@/lib/types";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/feedback/alert";
import { EmptyState } from "@/components/feedback/empty-state";
import { Spinner } from "@/components/feedback/spinner";
import { DocumentDetailDialog } from "@/components/knowledge/document-detail-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

const TOP_K_OPTIONS = [3, 5, 10, 20, 30, 50];

const WEIGHT_PRESETS = [
  { label: "Cân bằng", dense: 0.5 },
  { label: "Ngữ nghĩa", dense: 0.6 },
  { label: "Từ khóa", dense: 0.3 },
];

const EXAMPLE_QUERIES = [
  "Quy trình nghỉ phép của nhân viên",
  "Chính sách bảo mật dữ liệu khách hàng",
  "Điều kiện bảo hành sản phẩm",
];

interface SearchForm {
  query: string;
  topK: string;
  departmentId: string;
  denseWeight: number;
}

interface CitedTarget {
  documentId: string;
  childChunkId: string | null;
  heading: string | null;
  title: string;
}

function formatScore(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toFixed(4);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Tách truy vấn thành token tìm kiếm (bỏ hư từ quá ngắn), sắp xếp dài trước để highlight ưu tiên cụm dài. */
function tokenizeQuery(query: string): string[] {
  const tokens = new Set<string>();
  for (const raw of query.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length >= 2) tokens.add(raw);
  }
  return Array.from(tokens)
    .sort((left, right) => right.length - left.length)
    .slice(0, 12);
}

/** Cắt đoạn quanh vị trí khớp đầu tiên rồi bọc từ khóa trong <mark> để mắt bắt ngay bằng chứng. */
function HighlightedSnippet({ text, tokens }: { text: string; tokens: string[] }) {
  const snippet = useMemo(() => {
    if (tokens.length === 0) return { body: text, prefix: "", suffix: "" };
    const lower = text.toLowerCase();
    let firstMatch = -1;
    for (const token of tokens) {
      const index = lower.indexOf(token);
      if (index !== -1 && (firstMatch === -1 || index < firstMatch)) firstMatch = index;
    }
    const maxLength = 460;
    const start = firstMatch > 80 ? firstMatch - 80 : 0;
    const body = text.slice(start, start + maxLength);
    return {
      body,
      prefix: start > 0 ? "…" : "",
      suffix: start + maxLength < text.length ? "…" : "",
    };
  }, [text, tokens]);

  const nodes = useMemo<ReactNode[]>(() => {
    if (tokens.length === 0) return [snippet.body];
    const tokenSet = new Set(tokens);
    const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
    return snippet.body.split(pattern).map((part, index) => {
      if (part.length > 0 && tokenSet.has(part.toLowerCase())) {
        return (
          <mark
            key={index}
            className="rounded-[3px] bg-primary/20 px-0.5 font-medium text-foreground"
          >
            {part}
          </mark>
        );
      }
      return <span key={index}>{part}</span>;
    });
  }, [snippet.body, tokens]);

  return (
    <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">
      {snippet.prefix}
      {nodes}
      {snippet.suffix}
    </p>
  );
}

interface ScoreBarProps {
  label: string;
  value: string;
  ratio: number;
  tone: "primary" | "info" | "brand2";
}

function ScoreBar({ label, value, ratio, tone }: ScoreBarProps) {
  const width = Math.max(4, Math.min(100, Math.round(ratio * 100)));
  const toneClass =
    tone === "primary" ? "bg-primary" : tone === "info" ? "bg-info" : "bg-brand2";
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[10px]">
        <span className="truncate text-muted-foreground">{label}</span>
        <span className="font-mono text-foreground/80">{value}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div
          className={cn("h-full rounded-full transition-[width] duration-500 ease-out", toneClass)}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}

/** Trang Hybrid Search Explorer: FAISS + PostgreSQL FTS hợp nhất bằng RRF, hiển thị đầy đủ điểm thành phần. */
export function SearchPage() {
  const { me, isAdmin } = useAuth();
  const [form, setForm] = useState<SearchForm>({
    query: "",
    topK: "5",
    departmentId: "",
    denseWeight: 0.6,
  });
  const [target, setTarget] = useState<CitedTarget | null>(null);

  const departmentsQuery = useQuery({ queryKey: ["departments"], queryFn: departmentApi.list });
  const departments = departmentsQuery.data ?? [];

  /** Nhân viên chỉ thấy phòng ban của mình; phạm vi đọc thực tế vẫn do backend quyết định. */
  const selectableDepartments = useMemo(() => {
    if (isAdmin) return departments;
    return departments.filter((department) => department.id === me?.department_id);
  }, [departments, isAdmin, me?.department_id]);

  const searchMutation = useMutation({
    mutationFn: (payload: {
      query: string;
      top_k: number;
      department_id: string | null;
      dense_weight: number;
      sparse_weight: number;
    }) => searchApi.hybrid(payload),
  });

  const sparseWeight = Number((1 - form.denseWeight).toFixed(2));

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = form.query.trim();
    if (trimmed.length < 2 || searchMutation.isPending) return;
    searchMutation.mutate({
      query: trimmed,
      top_k: Number(form.topK),
      department_id: form.departmentId || null,
      dense_weight: form.denseWeight,
      sparse_weight: sparseWeight,
    });
  };

  const results = searchMutation.data?.results ?? [];
  const data = searchMutation.data;

  const highlightTokens = useMemo(
    () => tokenizeQuery(searchMutation.data?.query ?? ""),
    [searchMutation.data?.query],
  );

  const resultScale = useMemo(() => {
    const maxDense = Math.max(0, ...results.map((result) => result.dense_score ?? 0));
    const maxSparse = Math.max(0, ...results.map((result) => result.sparse_score ?? 0));
    const maxRrf = Math.max(0, ...results.map((result) => result.rrf_score ?? 0));
    return { maxDense, maxSparse, maxRrf };
  }, [results]);

  const runExample = (example: string): void => {
    setForm((current) => ({ ...current, query: example }));
    if (example.trim().length < 2) return;
    searchMutation.mutate({
      query: example,
      top_k: Number(form.topK),
      department_id: form.departmentId || null,
      dense_weight: form.denseWeight,
      sparse_weight: Number((1 - form.denseWeight).toFixed(2)),
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tìm kiếm lai"
        eyebrow="Hybrid Search Explorer"
        description="Kết hợp FAISS (ngữ nghĩa) và PostgreSQL Full-Text Search (từ khóa) bằng Reciprocal Rank Fusion k=60. Kết quả trả về theo đúng phạm vi ACL phòng ban của bạn."
      />

      <Card className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_140%_at_8%_-30%,hsl(var(--primary)/0.16),transparent_58%)]"
        />
        <CardContent className="relative space-y-4 p-5">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="group relative">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-px rounded-2xl bg-gradient-to-r from-primary/40 via-brand2/25 to-info/30 opacity-40 blur-[2px] transition-opacity duration-300 group-focus-within:opacity-90"
              />
              <div className="relative flex flex-col gap-2 rounded-2xl border border-hairline bg-elevated p-1.5 shadow-card sm:flex-row sm:items-center">
                <span className="relative flex flex-1 items-center">
                  <Search
                    className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    className="h-11 border-0 bg-transparent pl-9 text-sm shadow-none focus-visible:ring-0"
                    placeholder="Nhập câu hỏi hoặc cụm từ khóa (2–1000 ký tự)…"
                    value={form.query}
                    maxLength={1000}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, query: event.target.value }))
                    }
                    aria-label="Truy vấn tìm kiếm"
                  />
                </span>
                <Button
                  type="submit"
                  size="lg"
                  className="h-11 shrink-0"
                  disabled={form.query.trim().length < 2 || searchMutation.isPending}
                >
                  {searchMutation.isPending ? <Spinner /> : <Search />} Tìm kiếm
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> Gợi ý:
              </span>
              {EXAMPLE_QUERIES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => runExample(example)}
                  className="rounded-full border border-hairline bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground"
                >
                  {example}
                </button>
              ))}
              <span className="ml-auto hidden items-center gap-1.5 text-[10px] text-muted-foreground md:flex">
                <Kbd>Enter</Kbd> để tìm kiếm <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>

            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_160px_220px]">
              <div className="space-y-2.5 rounded-xl border border-hairline bg-muted/20 px-3.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="flex items-center gap-1.5">
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" /> Trọng số dung hợp
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="info" className="font-mono">
                      dense {form.denseWeight.toFixed(2)}
                    </Badge>
                    <Badge variant="violet" className="font-mono">
                      sparse {sparseWeight.toFixed(2)}
                    </Badge>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={form.denseWeight}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, denseWeight: Number(event.target.value) }))
                  }
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
                  aria-label="Trọng số tìm kiếm ngữ nghĩa FAISS"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {WEIGHT_PRESETS.map((preset) => {
                    const active = Math.abs(form.denseWeight - preset.dense) < 0.001;
                    return (
                      <Button
                        key={preset.label}
                        type="button"
                        variant={active ? "secondary" : "ghost"}
                        size="sm"
                        className={cn(
                          "h-6 rounded-full px-2 text-[10px]",
                          active && "border border-primary/25 text-foreground",
                        )}
                        onClick={() =>
                          setForm((current) => ({ ...current, denseWeight: preset.dense }))
                        }
                      >
                        {preset.label} {preset.dense.toFixed(1)}/{ (1 - preset.dense).toFixed(1)}
                      </Button>
                    );
                  })}
                  <span className="text-[10px] text-muted-foreground">
                    Kéo về 1 để ưu tiên ngữ nghĩa.
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="search-top-k">Số kết quả (Top-K)</Label>
                <Select
                  id="search-top-k"
                  value={form.topK}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, topK: event.target.value }))
                  }
                >
                  {TOP_K_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {value} phân đoạn
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="search-department">Phòng ban</Label>
                <Select
                  id="search-department"
                  value={form.departmentId}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, departmentId: event.target.value }))
                  }
                >
                  <option value="">Toàn bộ phạm vi được phép</option>
                  {selectableDepartments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </form>

          {searchMutation.isError ? (
            <Alert variant="destructive" title="Tìm kiếm thất bại">
              {describeApiError(searchMutation.error, "Vui lòng thử lại sau.")}
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      {searchMutation.isPending ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : data ? (
        data.total_found === 0 ? (
          <Card>
            <EmptyState
              icon={Search}
              title="Không tìm thấy phân đoạn phù hợp"
              description="Thử mở rộng phạm vi phòng ban, giảm trọng số từ khóa hoặc diễn đạt lại câu hỏi."
            />
          </Card>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>
                <span className="font-medium text-foreground">{formatNumber(data.total_found)}</span> phân đoạn cho
                “<span className="font-medium text-foreground">{data.query}</span>”
              </span>
              <Badge variant="outline">RRF k=60</Badge>
              <Badge variant="info" className="font-mono">
                dense {form.denseWeight.toFixed(2)}
              </Badge>
              <Badge variant="violet" className="font-mono">
                sparse {sparseWeight.toFixed(2)}
              </Badge>
              <span className="ml-auto hidden text-[10px] sm:inline">
                Thanh điểm chuẩn hóa theo kết quả cao nhất trong lần truy vấn này.
              </span>
            </div>

            {results.map((result: SearchResultItem, index: number) => {
              const denseRatio =
                resultScale.maxDense > 0 ? (result.dense_score ?? 0) / resultScale.maxDense : 0;
              const sparseRatio =
                resultScale.maxSparse > 0 ? (result.sparse_score ?? 0) / resultScale.maxSparse : 0;
              const rrfRatio =
                resultScale.maxRrf > 0 ? (result.rrf_score ?? 0) / resultScale.maxRrf : 0;
              return (
                <Card
                  key={result.child_chunk_id}
                  className="group relative overflow-hidden transition-colors hover:border-primary/30"
                >
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-0.5 bg-gradient-to-b from-primary via-primary/60 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                  />
                  <CardHeader className="flex-row flex-wrap items-start gap-3 space-y-0 p-4 pb-2">
                    <div
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold",
                        index === 0
                          ? "bg-gradient-to-br from-primary to-brand2 text-primary-foreground shadow-[0_8px_20px_-12px_hsl(var(--primary)/0.9)]"
                          : "border border-hairline bg-muted/60 text-foreground/80",
                      )}
                    >
                      #{index + 1}
                    </div>
                    <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] space-y-1">
                      <CardTitle className="truncate text-sm">{result.document_title}</CardTitle>
                      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {result.heading || "Không có tiêu đề phân đoạn"}
                        </span>
                      </p>
                    </div>
                    <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:shrink-0 sm:justify-end">
                      <Badge variant="default" className="font-mono">
                        RRF {formatScore(result.rrf_score)}
                      </Badge>
                      <Badge variant="info" className="font-mono">
                        D {formatScore(result.dense_score)}
                      </Badge>
                      <Badge variant="violet" className="font-mono">
                        S {formatScore(result.sparse_score)}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 p-4 pt-1">
                    <div className="overflow-hidden rounded-lg border border-primary/15 bg-primary/[0.05] px-3 py-2.5">
                      <HighlightedSnippet text={result.child_content} tokens={highlightTokens} />
                    </div>

                    <div className="flex flex-col gap-2.5 rounded-lg border border-hairline bg-muted/20 px-3 py-2.5 sm:flex-row sm:gap-5">
                      <ScoreBar
                        label="RRF"
                        value={formatScore(result.rrf_score)}
                        ratio={rrfRatio}
                        tone="primary"
                      />
                      <ScoreBar
                        label="Dense · FAISS"
                        value={formatScore(result.dense_score)}
                        ratio={denseRatio}
                        tone="info"
                      />
                      <ScoreBar
                        label="Sparse · FTS"
                        value={formatScore(result.sparse_score)}
                        ratio={sparseRatio}
                        tone="brand2"
                      />
                    </div>

                    <details className="group/parent">
                      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground">
                        <ChevronDown
                          className="h-3.5 w-3.5 transition-transform group-open/parent:rotate-180"
                          aria-hidden="true"
                        />
                        Ngữ cảnh Parent (dùng để tổng hợp câu trả lời)
                      </summary>
                      <div className="scrollbar-thin mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap rounded-lg border border-hairline bg-muted/20 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
                        {result.parent_content}
                      </div>
                    </details>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <Gauge className="h-3.5 w-3.5" aria-hidden="true" /> Dung hợp xếp hạng nghịch đảo
                        <span className="hidden font-mono sm:inline">
                          child={result.child_chunk_id.slice(0, 8)}
                        </span>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setTarget({
                            documentId: result.document_id,
                            childChunkId: result.child_chunk_id,
                            heading: result.heading,
                            title: result.document_title,
                          })
                        }
                      >
                        <Target /> Mở đúng đoạn trong tài liệu
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )
      ) : (
        <Card className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(90%_120%_at_50%_-20%,hsl(var(--brand2)/0.12),transparent_60%)]"
          />
          <EmptyState
            icon={Layers}
            title="Bắt đầu khám phá tri thức doanh nghiệp"
            description="Nhập câu hỏi để xem cách FAISS và FTS cùng đóng góp vào kết quả. Mỗi thẻ hiển thị điểm RRF, điểm dense và sparse riêng biệt."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {EXAMPLE_QUERIES.map((example) => (
                  <Button
                    key={example}
                    variant="outline"
                    size="sm"
                    onClick={() => runExample(example)}
                  >
                    {example}
                  </Button>
                ))}
              </div>
            }
          />
        </Card>
      )}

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
