import { cn } from '@/lib/utils';

// Wrapper de <div> plano (sin primitiva de Radix) con animación de pulso para
// placeholders de carga. Sin variantes cva.
function Skeleton({ className, ...props }) {
  return (
    <div
      className={cn('animate-pulse rounded-md bg-surface-muted', className)}
      {...props}
    />
  );
}

export { Skeleton };
