import type { ButtonHTMLAttributes, ComponentChildren, Ref } from 'preact';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-pz-primary text-pz-on-primary border-pz-primary hover:bg-pz-primary-hover hover:border-pz-primary-hover',
  secondary: 'bg-pz-panel text-pz-ink border-pz-control hover:bg-pz-soft',
  ghost: 'bg-transparent text-pz-ink border-transparent hover:bg-pz-soft',
  danger: 'bg-pz-panel text-pz-danger border-pz-control hover:bg-pz-danger-soft',
};

const look = (variant: ButtonVariant, className?: string) =>
  cx(
    'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 font-pz text-sm font-medium transition-colors',
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
    'disabled:cursor-not-allowed disabled:opacity-50',
    variants[variant],
    className,
  );

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class'> & {
  variant?: ButtonVariant;
  class?: string;
  buttonRef?: Ref<HTMLButtonElement>;
  children: ComponentChildren;
};

/** Botão do painel. Uma tela tem no máximo uma ação `primary`. */
export function Button({
  variant = 'secondary',
  type = 'button',
  class: className,
  buttonRef,
  children,
  ...props
}: ButtonProps) {
  return (
    <button ref={buttonRef} type={type} class={look(variant, className)} {...props}>
      {children}
    </button>
  );
}

type ButtonLinkProps = {
  href: string;
  target?: '_blank';
  rel?: string;
  'aria-label'?: string;
  onClick?: () => void;
  variant?: ButtonVariant;
  class?: string;
  children: ComponentChildren;
};

/** Link com cara de botão, para o que abre fora do Pazo. */
export function ButtonLink({
  variant = 'secondary',
  class: className,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <a class={cx(look(variant, className), 'no-underline')} {...props}>
      {children}
    </a>
  );
}
