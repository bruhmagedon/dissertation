import type { ComponentProps } from "react";
import { cn } from "cn";
import { Progress as ProgressPrimitive } from "radix-ui";

function Progress({ className, max = 100, value, ...props }: ComponentProps<typeof ProgressPrimitive.Root>) {
  const percent = max > 0 ? Math.min(100, Math.max(0, ((value ?? 0) / max) * 100)) : 0;
  return (
    <ProgressPrimitive.Root data-slot="progress" value={value} max={max}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)} {...props}>
      <ProgressPrimitive.Indicator data-slot="progress-indicator"
        className="size-full bg-primary motion-safe:transition-transform"
        style={{ transform: `translateX(${percent - 100}%)` }} />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
