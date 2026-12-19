import type { ComponentChildren } from 'preact';
import { scheduleMinutes } from '../../account/business-profile-contract';
import {
  controlClass,
  cx,
  FieldShell,
  HelpButton,
  SelectControl,
  type SelectOption,
} from '../components';
import type { GrowthAddonId } from '../../shared/vertical-contract';
import type { BusinessDeliveryProps } from './business-delivery-section';
import type { BusinessReceiptsProps } from './business-receipts-section';
import type { BusinessDraft, BusinessMeta } from './business-draft';

export type BusinessScreenState = {
  draft: BusinessDraft;
  meta: BusinessMeta;
  /** Há alterações na tela que ainda não foram salvas. */
  dirty: boolean;
  saving: boolean;
  conflict?: boolean;
  toolsBusy?: boolean;
  error: string;
  /** Entrega dos negócios que recebem pedidos, com gravação própria. */
  delivery?: BusinessDeliveryProps;
  /** Pix e Mercado Pago, com gravação própria. */
  receipts?: BusinessReceiptsProps;
};

export type BusinessScreenActions = {
  onChange: (patch: Partial<BusinessDraft>) => void;
  onSave: (focusField?: (id: string) => void) => void;
  onReload?: () => void;
  onToggleAddon?: (addon: GrowthAddonId, enabled: boolean) => void;
  onOpenAttendance?: () => void;
  onOpenConnections?: () => void;
  onArchive?: () => void;
};

export const choiceClass = cx(
  'inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-pz-control bg-pz-panel px-3.5 py-2 text-sm text-pz-ink hover:bg-pz-soft',
  'has-[:checked]:border-pz-primary has-[:checked]:ring-1 has-[:checked]:ring-pz-primary',
  'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent',
);
export const markClass = 'h-4 w-4 shrink-0 accent-[var(--pz-primary)]';
export const noticeClass =
  'm-0 rounded-lg bg-pz-attention-soft p-3 text-[13px] leading-relaxed text-pz-attention';

/** Pergunta com opções: o `fieldset` leva o `id` usado pelos atalhos que levam até ela. */
export function Question({
  id,
  title,
  help,
  hint,
  divided = true,
  children,
}: {
  id: string;
  title: string;
  help?: string;
  hint?: string;
  divided?: boolean;
  children: ComponentChildren;
}) {
  return (
    <fieldset
      id={id}
      class={cx(
        'm-0 flex min-w-0 flex-col gap-3 border-0 p-0',
        divided && 'border-t border-pz-line pt-5',
      )}
      aria-describedby={hint ? `${id}-hint` : undefined}
    >
      <legend class="float-left flex w-full items-center gap-1.5 p-0 text-sm font-semibold text-pz-ink">
        <span>{title}</span>
        {help && <HelpButton title={title} text={help} />}
      </legend>
      {hint && (
        <p id={`${id}-hint`} class="m-0 -mt-1 text-[13px] text-pz-muted">
          {hint}
        </p>
      )}
      {children}
    </fieldset>
  );
}

export function Choices<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T | '';
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div class="flex flex-wrap gap-2">
      {options.map((option) => (
        <label key={option.value} class={choiceClass}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            class={markClass}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

export function Checks<T extends string>({
  name,
  values,
  options,
  onChange,
}: {
  name: string;
  values: T[];
  options: { value: T; label: string }[];
  onChange: (values: T[]) => void;
}) {
  return (
    <div class="flex flex-wrap gap-2">
      {options.map((option) => (
        <label key={option.value} class={choiceClass}>
          <input
            type="checkbox"
            name={name}
            value={option.value}
            checked={values.includes(option.value)}
            onChange={(event) =>
              onChange(
                event.currentTarget.checked
                  ? [...values, option.value]
                  : values.filter((item) => item !== option.value),
              )
            }
            class={markClass}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const asOptions = (values: readonly string[], current: string): SelectOption[] =>
  [...values, ...(current && !values.includes(current) ? [current] : [])].map((value) => ({
    value,
    label: value,
  }));

/** Hora e minuto em dois seletores compactos. */
export function TimeSelect({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [hour = '08', minute = '00'] = value.split(':');
  return (
    <span class="inline-flex items-center gap-1">
      <span class="w-[4.75rem]">
        <SelectControl
          id={`${id}-hour`}
          aria-label={`${label}: hora`}
          options={asOptions(hours, hour)}
          value={hour}
          onChange={(event) => onChange(`${event.currentTarget.value}:${minute}`)}
        />
      </span>
      <span aria-hidden="true">:</span>
      <span class="w-[4.75rem]">
        <SelectControl
          id={`${id}-minute`}
          aria-label={`${label}: minuto`}
          options={asOptions(scheduleMinutes, minute)}
          value={minute}
          onChange={(event) => onChange(`${hour}:${event.currentTarget.value}`)}
        />
      </span>
    </span>
  );
}

export function TextInput({
  id,
  label,
  value,
  onInput,
  help,
  hint,
  placeholder,
  maxLength,
  class: className,
}: {
  id: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  help?: string;
  hint?: string;
  placeholder?: string;
  maxLength: number;
  class?: string;
}) {
  return (
    <FieldShell id={id} label={label} help={help} hint={hint} class={className}>
      <input
        id={id}
        type="text"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onInput={(event) => onInput(event.currentTarget.value)}
        class={cx(controlClass, 'h-11')}
      />
    </FieldShell>
  );
}

export function TextArea({
  id,
  label,
  value,
  onInput,
  hint,
  placeholder,
  maxLength,
  counter = false,
}: {
  id: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  hint?: string;
  placeholder?: string;
  maxLength: number;
  counter?: boolean;
}) {
  return (
    <FieldShell id={id} label={label} hint={hint}>
      <textarea
        id={id}
        rows={3}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onInput={(event) => onInput(event.currentTarget.value)}
        class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
      />
      {counter && (
        <span class="self-end text-[12px] tabular-nums text-pz-muted" aria-hidden="true">
          {value.length}/{maxLength}
        </span>
      )}
    </FieldShell>
  );
}

export function Select({
  id,
  label,
  value,
  options,
  onChange,
  empty = 'Não especificar',
}: {
  id: string;
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  empty?: string;
}) {
  return (
    <FieldShell id={id} label={label}>
      <SelectControl
        id={id}
        labelledBy={`${id}-label`}
        options={[{ value: '', label: empty }, ...asOptions(options, value)]}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </FieldShell>
  );
}
