import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type BadgeVariant = "default" | "secondary" | "destructive" | "outline" | "success" | "warning";

const variantClasses: Record<BadgeVariant, string> = {
  default: "bg-primary text-primary-foreground",
  secondary: "bg-secondary text-secondary-foreground",
  destructive: "bg-destructive text-destructive-foreground",
  outline: "border border-input text-foreground",
  success: "bg-emerald-600 text-white",
  warning: "bg-amber-500 text-white",
};

/** Small status/intent badge (shadcn/ui-style). */
export function Badge({
  variant = "default",
  className,
  style,
  title,
  children,
}: {
  variant?: BadgeVariant;
  className?: string;
  style?: CSSProperties | undefined;
  title?: string | undefined;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      style={style}
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        variantClasses[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
