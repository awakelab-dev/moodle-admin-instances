import * as React from "react"
import { cva } from "class-variance-authority";

import { cn } from "@/lib/utils"

// Wrapper de un <div> plano (sin primitiva de Radix), para etiquetas pequeñas.
// Variantes vía cva: default, secondary, destructive, success, outline.
const badgeVariants = cva(
  "inline-flex items-center rounded-control border px-2.5 py-0.5 text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-background",
  {
    variants: {
      variant: {
        default: "border-transparent bg-accent text-background",
        secondary: "border-border-soft bg-surface text-foreground",
        destructive: "border-transparent bg-destructive text-background",
        success: "border-transparent bg-success text-background",
        outline: "border-border-soft text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant,
  ...props
}) {
  return (<div className={cn(badgeVariants({ variant }), className)} {...props} />);
}

export { Badge, badgeVariants }
