import {
  Eye,
  FileSpreadsheet,
  FileText,
  Files,
  Layers,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { documentStatusLabel } from "@/lib/labels";
import { cn, formatBytes, formatDateTime, formatNumber, shortId } from "@/lib/utils";
import type { DocumentResponse } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type DocumentViewMode = "table" | "cards";

interface DocumentListProps {
  documents: DocumentResponse[];
  departmentNames: Map<string, string>;
  isAdmin: boolean;
  view: DocumentViewMode;
  onOpen: (document: DocumentResponse) => void;
  onDelete: (document: DocumentResponse) => void;
}

const STATUS_VARIANTS: Record<string, "success" | "warning" | "destructive"> = {
  PROCESSED: "success",
  PROCESSING: "warning",
  FAILED: "destructive",
};

const TYPE_TONES = [
  { match: ["pdf"], className: "bg-danger/10 text-danger", icon: FileText },
  { match: ["doc", "docx", "rtf"], className: "bg-info/10 text-info", icon: FileText },
  { match: ["xls", "xlsx", "csv"], className: "bg-success/10 text-success", icon: FileSpreadsheet },
  { match: ["md", "txt", "log", "rst"], className: "bg-brand2/10 text-brand2", icon: FileText },
] as const;

function resolveTypeTone(fileType: string): { className: string; icon: LucideIcon } {
  const normalized = fileType.toLowerCase();
  for (const tone of TYPE_TONES) {
    if (tone.match.some((extension) => normalized.includes(extension))) {
      return { className: tone.className, icon: tone.icon };
    }
  }
  return { className: "bg-muted text-muted-foreground", icon: Files };
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={STATUS_VARIANTS[status.toUpperCase()] ?? "secondary"} dot>
      {documentStatusLabel(status)}
    </Badge>
  );
}

function DepartmentLabel({
  departmentId,
  departmentNames,
}: {
  departmentId: string | null;
  departmentNames: Map<string, string>;
}) {
  if (!departmentId) {
    return (
      <Badge variant="outline" className="font-normal">
        Dùng chung
      </Badge>
    );
  }
  return (
    <span className="text-xs text-muted-foreground">
      {departmentNames.get(departmentId) ?? shortId(departmentId)}
    </span>
  );
}

function TypeTile({ fileType, size = "md" }: { fileType: string; size?: "md" | "lg" }) {
  const tone = resolveTypeTone(fileType);
  const Icon = tone.icon;
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg",
        size === "lg" ? "h-11 w-11 rounded-xl" : "h-9 w-9",
        tone.className,
      )}
      aria-hidden="true"
    >
      <Icon className={size === "lg" ? "h-5 w-5" : "h-4 w-4"} />
    </div>
  );
}

/** Bảng tài liệu mật độ cao cho màn hình lớn; toàn bộ hàng mở được bằng chuột hoặc bàn phím. */
function DocumentTable({ documents, departmentNames, isAdmin, onOpen, onDelete }: DocumentListProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Tài liệu</TableHead>
          <TableHead>Trạng thái</TableHead>
          <TableHead>Phòng ban</TableHead>
          <TableHead>Phân đoạn</TableHead>
          <TableHead>Dung lượng</TableHead>
          <TableHead>Ngày tải</TableHead>
          <TableHead className="pr-5 text-right">Thao tác</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {documents.map((document) => (
          <TableRow
            key={document.id}
            tabIndex={0}
            className="group cursor-pointer focus-visible:bg-accent/60 focus-visible:outline-none"
            onClick={() => onOpen(document)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpen(document);
              }
            }}
          >
            <TableCell className="pl-5">
              <div className="flex items-center gap-2.5">
                <TypeTile fileType={document.file_type} />
                <div className="min-w-0">
                  <p className="max-w-[300px] truncate text-xs font-medium">{document.title}</p>
                  <p className="max-w-[300px] truncate text-[10px] text-muted-foreground">
                    <span className="uppercase">{document.file_type}</span> ·{" "}
                    {document.file_name} · <span className="font-mono">{shortId(document.id)}</span>
                  </p>
                </div>
              </div>
            </TableCell>
            <TableCell>
              <StatusBadge status={document.status} />
            </TableCell>
            <TableCell>
              <DepartmentLabel
                departmentId={document.department_id}
                departmentNames={departmentNames}
              />
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="font-mono">
                  {formatNumber(document.parent_chunk_count)} P
                </Badge>
                <Badge variant="secondary" className="font-mono">
                  {formatNumber(document.child_chunk_count)} C
                </Badge>
              </div>
            </TableCell>
            <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
              {formatBytes(document.file_size_bytes)}
            </TableCell>
            <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
              {formatDateTime(document.created_at)}
            </TableCell>
            <TableCell className="pr-5">
              <div className="flex items-center justify-end gap-1 opacity-70 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Xem chi tiết ${document.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpen(document);
                  }}
                >
                  <Eye />
                </Button>
                {isAdmin ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive hover:text-destructive"
                    aria-label={`Xóa ${document.title}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(document);
                    }}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Lưới thẻ cho tablet/mobile và chế độ xem trực quan. */
function DocumentCardGrid({ documents, departmentNames, isAdmin, onOpen, onDelete }: DocumentListProps) {
  return (
    <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 xl:grid-cols-3">
      {documents.map((document) => (
        <div
          key={document.id}
          className="group relative flex flex-col gap-3 rounded-xl border border-hairline bg-card p-4 transition-colors hover:border-primary/30 hover:shadow-card"
        >
          <div className="flex items-start gap-3">
            <TypeTile fileType={document.file_type} size="lg" />
            <div className="min-w-0 flex-1">
              <button
                type="button"
                className="block w-full truncate text-left text-sm font-medium transition-colors hover:text-primary focus-visible:outline-none focus-visible:underline"
                onClick={() => onOpen(document)}
                title={document.title}
              >
                {document.title}
              </button>
              <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                <span className="uppercase">{document.file_type}</span> · {document.file_name}
              </p>
            </div>
            <StatusBadge status={document.status} />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="font-mono">
              <Layers className="h-3 w-3" aria-hidden="true" />
              {formatNumber(document.parent_chunk_count)} P
            </Badge>
            <Badge variant="secondary" className="font-mono">
              {formatNumber(document.child_chunk_count)} C
            </Badge>
            <DepartmentLabel
              departmentId={document.department_id}
              departmentNames={departmentNames}
            />
          </div>

          <div className="mt-auto flex items-center justify-between gap-2 border-t border-hairline pt-3">
            <span className="text-[10px] text-muted-foreground">
              {formatBytes(document.file_size_bytes)} · {formatDateTime(document.created_at)}
            </span>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon-sm" aria-label={`Xem chi tiết ${document.title}`} onClick={() => onOpen(document)}>
                <Eye />
              </Button>
              {isAdmin ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-destructive hover:text-destructive"
                  aria-label={`Xóa ${document.title}`}
                  onClick={() => onDelete(document)}
                >
                  <Trash2 />
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Chuyển chế độ xem bảng/lưới nhưng giữ nguyên toàn bộ hành vi mở và xóa tài liệu. */
export function DocumentList(props: DocumentListProps) {
  return props.view === "cards" ? <DocumentCardGrid {...props} /> : <DocumentTable {...props} />;
}
