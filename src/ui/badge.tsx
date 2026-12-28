import React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './cn';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-xs border px-1.5 py-px text-caption font-medium leading-4',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-fill-bubble text-tertiary',
        accent: 'border-accent-tint-strong bg-accent-tint text-accent-text',
        ok: 'border-success-border bg-success-tint text-success-text',
        warn: 'border-info-border bg-info-tint text-info-text',
        bad: 'border-destructive-border bg-destructive-tint text-destructive-text',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
