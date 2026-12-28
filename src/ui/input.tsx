import * as React from "react";
import { cn } from "./cn";

/** 文本输入框：规格与 craft-agents-oss ui/input.tsx 完全一致（field-surface 井 + hairline + focus-ring）。 */
const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      data-slot="input"
      className={cn(
        "field-surface flex h-control-lg w-full min-w-0 rounded-md px-2.5 py-1 text-base md:text-label file:border-0 file:bg-transparent file:text-label file:font-medium file:text-foreground disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
