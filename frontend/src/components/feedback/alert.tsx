import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

type AlertVariant = "info" | "success" | "warning" | "destructive";

interface AlertProps {
  variant?: AlertVariant;
  title?: string;
  children: ReactNode;
  className?: string;
}

const variantStyles: Record<
  AlertVariant,
  { wrapper: string; iconTone: string; titleTone: string; icon: typeof Info }
> = {
  info: {
    wrapper: "border-info/25 bg-info/[0.07]",
    iconTone: "text-info",
    titleTone: "text-info",
    icon: Info,
  },
  success: {
    wrapper: "border-success/25 bg-success/[0.07]",
    iconTone: "text-success",
    titleTone: "text-success",
    icon: CheckCircle2,
  },
  warning: {
    wrapper: "border-warning/30 bg-warning/[0.08]",
    iconTone: "text-warning",
    titleTone: "text-warning",
    icon: TriangleAlert,
  },
  destructive: {
    wrapper: "border-danger/30 bg-danger/[0.08]",
    iconTone: "text-danger",
    titleTone: "text-danger",
    icon: AlertCircle,
  },
};

export function Alert({ variant = "info", title, children, className }: AlertProps) {
  const { wrapper, iconTone, titleTone, icon: Icon } = variantStyles[variant];
  return (
    <div
      role="alert"
      className={cn("flex gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs", wrapper, className)}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", iconTone)} aria-hidden="true" />
      <div className="space-y-0.5 leading-relaxed text-foreground/80">
        {title ? <p className={cn("font-semibold", titleTone)}>{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
