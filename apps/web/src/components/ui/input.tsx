import * as React from "react";
import { cn } from "@/lib/utils";

/** Shared text/select input styling (shadcn/ui-style). */
export const inputClasses =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

/** Text input with standard styling. */
export const Input = React.forwardRef<HTMLInputElement, InputProps>(({ className, type = "text", ...props }, ref) => (
  <input type={type} ref={ref} className={cn(inputClasses, className)} {...props} />
));
Input.displayName = "Input";
