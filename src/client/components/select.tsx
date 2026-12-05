import type { PartialSelectHTMLAttributes } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { cx } from './cx';

export type SelectOption = {
  value: string;
  label: string;
  selected?: boolean;
  disabled?: boolean;
} & Record<`data-${string}`, string>;

export type SelectControlProps = Omit<
  PartialSelectHTMLAttributes<HTMLSelectElement>,
  'label' | 'class' | 'role' | 'multiple'
> & {
  options: SelectOption[];
  /** Id do rótulo visível que nomeia o campo; sem ele, use `aria-label`. */
  labelledBy?: string;
  selectRef?: (el: HTMLSelectElement | null) => void;
};

/** Evento que pede aos seletores para reler o valor depois de uma troca feita por código. */
export const selectSyncEvent = 'pz-select-sync';

/** Atualiza o texto dos seletores dentro de `root` depois de trocar `select.value` por código. */
export function syncSelects(root: ParentNode = document) {
  for (const select of Array.from(root.querySelectorAll('[data-pz-select] select')))
    select.dispatchEvent(new Event(selectSyncEvent));
}

const controlBase = cx(
  'flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-pz-control bg-pz-panel pl-3 pr-2.5',
  'text-left text-[15px] text-pz-ink',
  'focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft',
  'disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-pz-danger',
);

type Item = { value: string; label: string; disabled?: boolean; divider?: boolean };

/** Usa o texto atual do `<option>`: o painel reescreve alguns conforme o tipo de equipe. */
function readItems(options: SelectOption[], select: HTMLSelectElement | null): Item[] {
  const rendered = new Map(
    Array.from(select?.options ?? []).map((option) => [option.value, option]),
  );
  return options.map((option) => ({
    value: option.value,
    label: rendered.get(option.value)?.textContent?.trim() || option.label,
    disabled: option.disabled,
    divider: 'data-divider-before' in option,
  }));
}

/**
 * Seletor do painel: o `<select>` nativo fica escondido e guarda o valor, a validação e os
 * eventos; a pessoa usa um botão com uma lista própria, igual em todos os aparelhos.
 */
export function SelectControl({
  options,
  labelledBy,
  id,
  disabled,
  'aria-describedby': describedBy,
  defaultValue,
  selectRef,
  ...rest
}: SelectControlProps) {
  const select = useRef<HTMLSelectElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const refresh = () => setTick((tick) => tick + 1);
  const listId = `${id ?? 'select'}-options`;
  const ariaLabel = rest['aria-label'] as string | undefined;

  // Ligado já na montagem: quem preenche o formulário logo em seguida chama `syncSelects`.
  useLayoutEffect(() => {
    const element = select.current;
    if (!element) return;
    // O Preact não aplica `defaultValue` em `<select>`: o valor inicial entra na montagem.
    if (defaultValue !== undefined && rest.value === undefined) {
      element.value = String(defaultValue);
      refresh();
    }
    element.addEventListener('change', refresh);
    element.addEventListener(selectSyncEvent, refresh);
    return () => {
      element.removeEventListener('change', refresh);
      element.removeEventListener(selectSyncEvent, refresh);
    };
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const root = button.current?.parentElement;
      if (root && !root.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [open]);

  // A lista abre na camada do topo (popover) com posição fixa: nenhum cartão com `overflow`
  // a corta e ela fica acima de modais, sem sair do lugar no DOM (eventos e foco seguem iguais).
  useLayoutEffect(() => {
    const element = list.current;
    const anchor = button.current;
    if (!open || !element || !anchor) return;
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const height = window.innerHeight;
      const room = height - box.bottom;
      const above = room < 260 && box.top > room;
      element.style.left = `${box.left}px`;
      element.style.width = `${box.width}px`;
      element.style.top = above ? 'auto' : `${box.bottom + 6}px`;
      element.style.bottom = above ? `${height - box.top + 6}px` : 'auto';
      element.style.maxHeight = `${Math.max(120, Math.min(256, (above ? box.top : room) - 12))}px`;
    };
    place();
    if (typeof element.showPopover === 'function' && !element.matches(':popover-open'))
      element.showPopover();
    element
      .querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest' });
    const onScroll = (event: Event) => {
      if (!element.contains(event.target as Node)) place();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  const items = readItems(options, select.current);
  const controlled = rest.value === undefined ? undefined : String(rest.value);
  const domValue = select.current?.value;
  const selectedValue =
    controlled ?? domValue ?? options.find((option) => option.selected)?.value ?? options[0]?.value;
  const selectedIndex = items.findIndex((item) => item.value === selectedValue);
  const shown = items[selectedIndex]?.label ?? items[0]?.label ?? '';
  const isDisabled = Boolean(disabled);

  const choose = (index: number) => {
    const element = select.current;
    const item = items[index];
    setOpen(false);
    button.current?.focus();
    if (!element || !item || item.disabled) return;
    if (element.value !== item.value) {
      element.value = item.value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }
    refresh();
  };

  const move = (from: number, step: number) => {
    for (let index = from + step; index >= 0 && index < items.length; index += step) {
      const item = items[index];
      if (item && !item.disabled) return index;
    }
    return from;
  };

  const openList = () => {
    if (isDisabled) return;
    setActive(selectedIndex >= 0 ? selectedIndex : move(-1, 1));
    setOpen(true);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === 'Tab') setOpen(false);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(move(active, event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setActive(event.key === 'Home' ? move(-1, 1) : move(items.length, -1));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(active);
    }
  };

  return (
    <span class="relative block" data-pz-select>
      <select
        ref={(el) => {
          select.current = el;
          selectRef?.(el);
        }}
        id={id}
        data-native
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        class="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        onFocus={() => button.current?.focus()}
        {...rest}
      >
        {options.map(({ value, label: text, selected, disabled: off, ...data }) => (
          <option key={value} value={value} selected={selected} disabled={off} {...data}>
            {text}
          </option>
        ))}
      </select>
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : ariaLabel}
        aria-describedby={describedBy}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={isDisabled}
        class={controlBase}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
      >
        <span class="truncate">{shown}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          class={cx('h-4 w-4 shrink-0 text-pz-muted transition-transform', open && 'rotate-180')}
        >
          <path
            d="M4 6l4 4 4-4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
      </button>
      {open && (
        <div
          ref={list}
          id={listId}
          role="listbox"
          popover="manual"
          aria-labelledby={labelledBy}
          aria-label={labelledBy ? undefined : ariaLabel}
          class={cx(
            'fixed z-50 m-0 flex max-h-64 flex-col gap-0.5 overflow-auto rounded-lg',
            'border border-pz-line bg-pz-panel p-1 text-pz-ink shadow-[0_8px_24px_rgba(11,11,15,0.12)]',
          )}
        >
          {items.flatMap((item, index) => {
            const selected = index === selectedIndex;
            const option = (
              <div
                key={item.value}
                id={`${listId}-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={selected}
                aria-disabled={item.disabled || undefined}
                class={cx(
                  'flex min-h-11 items-center justify-between gap-3 rounded-md px-3 py-2 text-[15px] leading-snug text-pz-ink',
                  index === active && 'bg-pz-soft',
                  selected && 'font-semibold',
                  item.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                )}
                onPointerEnter={() => setActive(index)}
                onClick={() => choose(index)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    choose(index);
                  }
                }}
              >
                <span>{item.label}</span>
                {selected && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 16 16"
                    class="h-4 w-4 shrink-0 text-pz-accent"
                  >
                    <path
                      d="M3.5 8.5l3 3 6-7"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                )}
              </div>
            );
            // `data-divider-before` separa grupos de opções, como no seletor antigo.
            return item.divider && index > 0
              ? [
                  <div
                    key={`divider-${item.value}`}
                    role="presentation"
                    data-divider
                    class="mx-2 my-1 h-px shrink-0 bg-pz-line"
                  />,
                  option,
                ]
              : [option];
          })}
        </div>
      )}
    </span>
  );
}
