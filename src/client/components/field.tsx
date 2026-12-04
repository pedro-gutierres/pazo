import { cx } from './cx';

type TextFieldProps = {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  name?: string;
  type?: 'text' | 'email' | 'tel' | 'url' | 'number' | 'search';
  value?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  maxLength?: number;
  autoComplete?: string;
  inputMode?: 'text' | 'email' | 'tel' | 'url' | 'numeric' | 'decimal' | 'search';
  onInput?: (value: string) => void;
};

/** Campo de texto com rótulo, dica e erro ligados por `aria-describedby`. */
export function TextField({
  id,
  label,
  hint,
  error,
  type = 'text',
  onInput,
  ...props
}: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div class="flex flex-col gap-1.5 font-pz">
      <label for={id} class="text-sm font-medium text-pz-ink">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        class={cx(
          'h-11 rounded-lg border bg-pz-panel px-3 text-base text-pz-ink placeholder:text-pz-muted',
          'focus:outline-none focus:ring-[3px]',
          error
            ? 'border-pz-danger focus:ring-pz-danger-soft'
            : 'border-pz-control focus:border-pz-accent focus:ring-pz-accent-soft',
        )}
        // Os tipos do Preact 11 separam cada `type` de input; todos estes aceitam texto livre.
        type={type as 'text'}
        onInput={onInput && ((event) => onInput(event.currentTarget.value))}
        {...props}
      />
      {hint && (
        <span id={hintId} class="text-[13px] text-pz-muted">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} class="text-[13px] text-pz-danger">
          {error}
        </span>
      )}
    </div>
  );
}
