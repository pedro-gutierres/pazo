import { cx } from './cx';

/** Chave liga/desliga acessível (`role="switch"`). */
export function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      class={cx(
        'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
        'disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-pz-primary' : 'bg-pz-control',
      )}
    >
      <span
        aria-hidden="true"
        class={cx(
          'absolute h-[18px] w-[18px] rounded-full bg-white transition-transform',
          checked ? 'translate-x-[19px]' : 'translate-x-[3px]',
        )}
      />
    </button>
  );
}
