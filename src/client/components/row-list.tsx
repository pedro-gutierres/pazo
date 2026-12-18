import { useEffect, useRef, useState } from 'preact/hooks';
import { cx } from './cx';
import { PazoIcon } from './pazo-icon';

/** Lista única da Conta: Meus negócios e Pessoas e acessos. */
export const listClass =
  'm-0 flex list-none flex-col divide-y divide-pz-line rounded-xl border border-pz-line bg-pz-panel p-0';

export const rowClass =
  'relative flex min-h-[76px] items-center gap-5 px-5 py-3 first:rounded-t-xl last:rounded-b-xl';

/** Linha em que um link ou botão cobre tudo: escurece sob o mouse e mostra o foco inteiro. */
export const rowLinkClass = cx(
  'transition-colors hover:bg-pz-soft',
  'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-pz-accent',
);

type DataAttributes = Record<`data-${string}`, string | boolean>;
export type RowMenuItem = { label: string; onSelect: () => void; data?: DataAttributes };

/** Menu ⋯ da linha. */
export function RowMenu({
  id,
  label,
  items,
  trigger: triggerData,
}: {
  id: string;
  label: string;
  items: RowMenuItem[];
  trigger?: DataAttributes;
}) {
  const [open, setOpen] = useState(false);
  // Ao lado direito do ⋯; perto da borda da tela, do lado esquerdo dele. Fechado, espera à
  // esquerda: à direita, mesmo invisível, faria a tela do celular rolar de lado.
  const [toLeft, setToLeft] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={box} class={cx('relative shrink-0', open ? 'z-20' : 'z-10')}>
      <button
        ref={trigger}
        type="button"
        class="grid h-9 w-9 place-items-center rounded-lg text-pz-muted hover:bg-pz-soft hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (!open)
            setToLeft(window.innerWidth - (box.current?.getBoundingClientRect().right ?? 0) < 190);
          setOpen(!open);
        }}
        {...triggerData}
      >
        <PazoIcon name="more" class="h-5 w-5" />
      </button>
      {/* Abre colado ao ⋯, com o mesmo efeito curto ao abrir e ao fechar. */}
      <div
        id={id}
        data-open={open}
        inert={!open}
        class={cx(
          'absolute z-20 flex w-max flex-col rounded-lg border border-pz-line bg-pz-panel p-1 shadow-md',
          'transition-[opacity,transform,visibility] duration-150 ease-out motion-reduce:transition-none',
          toLeft
            ? 'right-full top-0 mr-1 origin-top-right'
            : 'left-full top-0 ml-1 origin-top-left',
          open ? 'visible scale-100 opacity-100' : 'invisible scale-95 opacity-0',
        )}
      >
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            class="rounded-md px-2.5 py-1.5 text-left text-[13px] leading-5 text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent"
            onClick={() => {
              setOpen(false);
              item.onSelect();
            }}
            {...item.data}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Criar é mais uma linha da lista, com o losango ainda vazio. */
export function AddRow({ id, label, onClick }: { id: string; label: string; onClick: () => void }) {
  return (
    <li class={cx(rowClass, rowLinkClass)}>
      <span
        aria-hidden="true"
        class="grid h-9 w-9 shrink-0 rotate-45 place-items-center rounded-[30%] border border-dashed border-pz-control text-pz-muted"
      >
        <PazoIcon name="plus" class="h-4 w-4 -rotate-45" />
      </span>
      <button
        type="button"
        id={id}
        class="flex-1 text-left text-[15px] font-medium text-pz-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
        onClick={onClick}
      >
        {label}
      </button>
    </li>
  );
}
