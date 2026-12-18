import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva } from "class-variance-authority";

import { cn } from "@/lib/utils"

// Wrapper de <button> (o del elemento que indique `asChild` vía Radix Slot).
// Variantes vía cva: variant (default/destructive/outline/secondary/ghost/link)
// y size (default/sm/lg/icon).
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-60 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-accent text-background border border-accent hover:bg-brand-strong hover:text-background hover:border-brand-strong",
        destructive: "bg-destructive text-background border border-destructive hover:opacity-90",
        outline: "border border-border-soft bg-surface text-foreground hover:bg-background",
        secondary: "border border-border-soft bg-surface text-foreground hover:bg-brand-strong hover:text-background",
        ghost: "text-foreground hover:bg-foreground/10",
        link: "text-accent underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-control px-3",
        lg: "h-11 rounded-control px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const Button = React.forwardRef(({ className, variant, size, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : "button"
  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      ref={ref}
      {...props} />
  );
})
Button.displayName = "Button"

export { Button, buttonVariants }
