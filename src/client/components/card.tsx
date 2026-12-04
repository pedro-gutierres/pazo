import type { ComponentChildren } from 'preact';
import { cx } from './cx';

/** Superfície com borda fina, cantos de 12 px e respiro de 20 px. */
export function Card({
  class: className,
  children,
}: {
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <div
      class={cx(
        'flex flex-col gap-3.5 rounded-xl border border-pz-line bg-pz-panel p-5',
        className,
      )}
    >
      {children}
    </div>
  );
}
