// Classes da identidade nova para as molduras desenhadas no servidor (mesmo visual de src/client/components).
const focus =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const button = `inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;

export const pz = {
  primary: `${button} border-pz-primary bg-pz-primary font-semibold text-pz-on-primary hover:bg-pz-primary-hover`,
  secondary: `${button} border-pz-control bg-pz-panel font-medium text-pz-ink hover:bg-pz-soft`,
  ghost: `${button} border-transparent bg-transparent font-medium text-pz-ink hover:bg-pz-soft`,
  danger: `${button} border-transparent bg-transparent font-medium text-pz-danger hover:bg-pz-danger-soft`,
  iconButton: `inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft ${focus}`,
  panel: 'rounded-xl border border-pz-line bg-pz-panel',
  field: 'flex min-w-0 flex-col gap-1.5 text-sm font-medium text-pz-ink',
  hint: 'm-0 text-[13px] font-normal text-pz-muted',
  control:
    'h-11 w-full rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] font-normal text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:cursor-not-allowed disabled:opacity-60',
  textarea:
    'w-full rounded-lg border border-pz-control bg-pz-panel px-3 py-2.5 text-[15px] font-normal leading-relaxed text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft',
  checkbox: 'h-4 w-4 shrink-0 accent-pz-primary',
  /** Opção marcável em forma de botão (rádio ou caixa), com a borda preta quando marcada. */
  choice:
    'inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-pz-control bg-pz-panel px-3.5 py-2 text-sm text-pz-ink hover:bg-pz-soft has-[:checked]:border-pz-primary has-[:checked]:ring-1 has-[:checked]:ring-pz-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent',
  help: 'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-pz-control text-[11px] font-semibold leading-none text-pz-muted hover:border-pz-accent hover:text-pz-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
  notice: 'rounded-lg bg-pz-attention-soft p-3 text-[13px] leading-relaxed text-pz-attention',
  /** Janela modal: o `<dialog>` cobre a tela e o cartão segue a identidade nova. */
  dialogCard:
    'pz-root font-pz text-pz-ink flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-xl border border-pz-line bg-pz-panel shadow-[0_16px_48px_rgba(11,11,15,0.18)]',
  dialogHead: 'flex shrink-0 items-center justify-between gap-3 border-b border-pz-line px-5 py-4',
  dialogTitle: 'm-0 text-base font-semibold text-pz-ink',
  dialogBody: 'custom-scroll flex flex-col gap-4 overflow-y-auto p-5',
  dialogFoot: 'flex flex-wrap items-center justify-end gap-2 border-t border-pz-line pt-4',
} as const;
