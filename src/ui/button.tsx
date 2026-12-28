import React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './cn';

/**
 * Button —— 对齐 craft-agents-oss 设计规范：
 * 主操作实色强调；次级为 raised 中性底 + elev-1；幽灵透明；
 * hover 瞬时、移出 100ms、按下缩放 .97（motion-press）。
 */
const buttonVariants = cva(
  'motion-press inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium select-none ' +
    'disabled:pointer-events-none disabled:text-disabled [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-4',
  {
    variants: {
      variant: {
        primary: 'state-overlay bg-accent-solid text-on-accent disabled:bg-fill-hover',
        secondary: 'state-overlay bg-raised text-foreground shadow-elev-1 disabled:bg-fill-hover disabled:shadow-none',
        ghost: 'text-foreground hover:bg-fill-hover active:bg-fill-pressed',
        danger: 'text-destructive hover:bg-destructive-tint active:bg-destructive-tint',
        link: 'text-accent underline-offset-4 hover:underline',
        // 兼容旧调用名（对应 craft 的 deprecated 别名）
        default: 'state-overlay bg-accent-solid text-on-accent disabled:bg-fill-hover',
        outline: 'state-overlay bg-raised text-foreground shadow-elev-1 disabled:bg-fill-hover disabled:shadow-none',
        destructive: 'state-overlay bg-destructive-solid text-on-destructive disabled:bg-fill-hover',
      },
      size: {
        sm: 'h-control-sm rounded-sm px-2 text-label-sm',
        md: 'h-control px-2.5 text-label',
        lg: 'h-control-lg px-3 text-label',
        'icon-sm': 'size-control-sm rounded-sm',
        icon: 'size-control',
        'icon-lg': 'size-control-lg',
        default: 'h-control px-2.5 text-label',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  ),
);
Button.displayName = 'Button';

export { buttonVariants };
