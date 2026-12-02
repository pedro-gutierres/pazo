import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-pz-brand text-pz-on-brand border-pz-brand hover:bg-pz-brand-hover hover:border-pz-brand-hover',
  secondary: 'bg-pz-panel text-pz-ink border-pz-control hover:bg-pz-soft',
  ghost: 'bg-transparent text-pz-brand border-transparent hover:bg-pz-brand-soft',
  danger: 'bg-pz-panel text-pz-danger border-pz-control hover:bg-pz-danger-soft',
};

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class'> & {
  variant?: ButtonVariant;
  class?: string;
  children: ComponentChildren;
};

/** Botão do painel. Uma tela tem no máximo uma ação `primary`. */
export function Button({ variant = 'secondary', type = 'button', class: className, children, ...props }: ButtonProps) {
  return (
    <button
      type={type}
      class={cx(
        'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 font-pz text-sm font-medium transition-colors',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-brand',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
