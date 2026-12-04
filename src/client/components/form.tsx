import type {
  ComponentChildren,
  PartialInputHTMLAttributes,
  PartialSelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'preact';
import { cx } from './cx';
import { type SelectOption, SelectControl } from './select';

/** Aparência comum de campos de texto, seletores e áreas de texto. */
export const controlClass = cx(
  'w-full rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] text-pz-ink placeholder:text-pz-muted',
  'focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft',
  'disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-pz-danger',
);

/** Botão "?" que abre a ajuda flutuante compartilhada do painel (`data-pazo-help`). */
export function HelpButton({
  title,
  text,
  symbol = '?',
  ...rest
}: { title: string; text: string; symbol?: string } & Record<string, unknown>) {
  return (
    <button
      type="button"
      aria-label={`Ajuda sobre ${title.toLocaleLowerCase('pt-BR')}`}
      data-pazo-help={text}
      data-pazo-help-hover
      class={cx(
        'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-pz-control',
        'text-[11px] font-semibold leading-none text-pz-muted hover:border-pz-accent hover:text-pz-accent',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
      )}
      {...rest}
    >
      {symbol}
    </button>
  );
}

type ShellProps = {
  id: string;
  label: string;
  help?: string;
  /** Símbolo do botão de ajuda: "?" para dúvidas, "i" para informação. */
  helpSymbol?: string;
  hint?: string;
  hidden?: boolean;
  class?: string;
  children: ComponentChildren;
} & Record<`data-${string}`, string | boolean | undefined>;

function focusCustomSelect(id: string, event: Event) {
  // No seletor próprio, a ativação do rótulo vai para o botão, não para o nativo escondido.
  const custom = document.getElementById(id)?.closest('[data-pz-select]');
  if (!custom) return;
  event.preventDefault();
  custom.querySelector<HTMLElement>('[role="combobox"]')?.focus();
}

/** Rótulo, ajuda opcional, controle e dica de um campo. */
export function FieldShell({
  id,
  label,
  help,
  helpSymbol,
  hint,
  hidden,
  class: className,
  children,
  ...data
}: ShellProps) {
  return (
    <div class={cx('flex flex-col gap-1.5', className)} hidden={hidden} {...data}>
      <span class="flex items-center gap-1.5">
        <label
          id={`${id}-label`}
          for={id}
          class="text-sm font-medium text-pz-ink"
          onClick={(event) => focusCustomSelect(id, event)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') focusCustomSelect(id, event);
          }}
        >
          {label}
        </label>
        {help && <HelpButton title={label} text={help} symbol={helpSymbol} />}
      </span>
      {children}
      {hint && (
        <span id={`${id}-hint`} class="text-[13px] text-pz-muted">
          {hint}
        </span>
      )}
    </div>
  );
}

type SelectProps = Omit<
  PartialSelectHTMLAttributes<HTMLSelectElement>,
  'id' | 'label' | 'class' | 'role' | 'multiple'
> & {
  id: string;
  label: string;
  options: SelectOption[];
  help?: string;
  hint?: string;
  shell?: Record<`data-${string}`, string | boolean | undefined>;
  hidden?: boolean;
  selectRef?: (el: HTMLSelectElement | null) => void;
};

export function SelectField({
  id,
  label,
  options,
  help,
  hint,
  shell,
  hidden,
  ...rest
}: SelectProps) {
  return (
    <FieldShell id={id} label={label} help={help} hint={hint} hidden={hidden} {...shell}>
      <SelectControl
        id={id}
        options={options}
        labelledBy={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...rest}
      />
    </FieldShell>
  );
}

type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'label' | 'class'> & {
  id: string;
  label: string;
  help?: string;
  hint?: string;
  textAreaRef?: (el: HTMLTextAreaElement | null) => void;
};

export function TextAreaField({ id, label, help, hint, textAreaRef, ...rest }: TextAreaProps) {
  return (
    <FieldShell id={id} label={label} help={help} hint={hint}>
      <textarea
        ref={textAreaRef}
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
        {...rest}
      />
    </FieldShell>
  );
}

type InputProps = Omit<
  PartialInputHTMLAttributes<HTMLInputElement>,
  'id' | 'label' | 'class' | 'type' | 'role' | 'list'
> & {
  id: string;
  label: string;
  type?: 'text' | 'tel' | 'url' | 'email';
  help?: string;
  hint?: string;
  inputClass?: string;
  shell?: Record<`data-${string}`, string | boolean | undefined>;
  hidden?: boolean;
  inputRef?: (el: HTMLInputElement | null) => void;
};

/** Campo de texto não controlado: o valor vive no próprio elemento do formulário. */
export function InputField({
  id,
  label,
  help,
  hint,
  type = 'text',
  inputClass,
  shell,
  hidden,
  inputRef,
  ...rest
}: InputProps) {
  return (
    <FieldShell id={id} label={label} help={help} hint={hint} hidden={hidden} {...shell}>
      <input
        ref={inputRef}
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        // Os tipos do Preact 11 separam cada `type` de input; todos estes aceitam texto livre.
        type={type as 'text'}
        class={cx(controlClass, 'h-11', inputClass)}
        {...rest}
      />
    </FieldShell>
  );
}

type SectionProps = {
  title: string;
  help?: string;
  hidden?: boolean;
  children: ComponentChildren;
} & Record<`data-${string}`, string | boolean | undefined>;

/** Grupo de campos com título, em superfície de painel. */
/** Seção de formulário com título `h3`, em superfície de painel. */
export function PanelSection({ title, help, hidden, children, ...data }: SectionProps) {
  return (
    <section
      class="flex min-w-0 flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-5"
      hidden={hidden}
      {...data}
    >
      <h3 class="m-0 flex items-center gap-1.5 text-base font-semibold text-pz-ink">
        <span>{title}</span>
        {help && <HelpButton title={title} text={help} />}
      </h3>
      {children}
    </section>
  );
}

export function FormSection({ title, help, hidden, children, ...data }: SectionProps) {
  return (
    <fieldset
      class="m-0 flex min-w-0 flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-5"
      hidden={hidden}
      {...data}
    >
      <legend class="float-left mb-0 flex w-full items-center gap-1.5 p-0 text-base font-semibold text-pz-ink">
        <span>{title}</span>
        {help && <HelpButton title={title} text={help} />}
      </legend>
      {children}
    </fieldset>
  );
}
