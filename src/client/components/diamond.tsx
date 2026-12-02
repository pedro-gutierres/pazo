import { cx } from './cx';

/** O losango da logo do Pazo, usado como marcador de estado e de item ativo. */
export function Diamond({ size = 6, class: className }: { size?: number; class?: string }) {
  return (
    <span
      aria-hidden="true"
      class={cx('inline-block shrink-0 rotate-45 rounded-[1.5px] bg-current', className)}
      style={{ width: `${size}px`, height: `${size}px` }}
    />
  );
}
