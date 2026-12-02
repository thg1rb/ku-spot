import * as React from "react";
import { cn } from "cn";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "campus-control-surface flex field-sizing-content min-h-16 w-full min-w-0 py-2 px-3 text-base outline-none transition-[color,background-color,border-color] duration-150 ease-out placeholder:text-muted-foreground disabled:cursor-not-allowed focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 aria-invalid:enabled:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/15 md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
