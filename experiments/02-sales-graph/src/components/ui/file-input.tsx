import type { ComponentProps, ReactNode } from "react";
import { Upload } from "lucide-react";
import { cn } from "cn";
import { buttonVariants } from "./button";

function FileInput({
  children,
  ...props
}: Omit<ComponentProps<"input">, "type" | "children"> & { children: ReactNode }) {
  return (
    <label data-slot="file-input" className={cn(buttonVariants({
      variant: "outline",
    }), "h-auto min-h-9 w-fit max-w-full cursor-pointer whitespace-normal py-1 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/30")}>
      <Upload aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      <input type="file" className="sr-only" {...props} />
    </label>
  );
}

export { FileInput };
