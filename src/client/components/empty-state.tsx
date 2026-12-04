import type { ComponentChildren } from 'preact';

/** Tela vazia: diz o que falta e oferece a próxima ação. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ComponentChildren;
  action?: ComponentChildren;
}) {
  return (
    <div class="flex flex-col items-start gap-2.5 rounded-xl border border-dashed border-pz-control px-6 py-8 font-pz">
      <strong class="text-base font-semibold text-pz-ink">{title}</strong>
      {children && <p class="m-0 text-[15px] leading-normal text-pz-muted">{children}</p>}
      {action && <div class="mt-1">{action}</div>}
    </div>
  );
}
