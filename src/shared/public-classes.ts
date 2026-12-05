import { pz } from './pz-classes';

const textButton =
  'inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-medium text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

export const pub = {
  body: 'pz-root m-0 min-h-dvh bg-pz-bg font-pz text-pz-ink antialiased',
  main: 'mx-auto flex w-full max-w-[440px] flex-col gap-6 px-5 pb-20 pt-8 sm:pt-14',
  intro: 'flex flex-col gap-2 text-center',
  title: 'm-0 text-[26px] font-semibold leading-tight tracking-tight text-pz-ink sm:text-[28px]',
  lead: 'm-0 text-[15px] leading-relaxed text-pz-muted',
  card: 'flex flex-col gap-4 rounded-2xl border border-pz-line bg-pz-panel p-5 sm:p-6',
  form: 'flex flex-col gap-4',
  field: pz.field,
  control: pz.control,
  readonly: `${pz.control} bg-pz-soft text-pz-muted`,
  code: `${pz.control} text-center font-mono text-lg tracking-[0.4em]`,
  passwordWrap: 'relative',
  password: `${pz.control} pr-24`,
  passwordToggle:
    'absolute right-1.5 top-1/2 inline-flex h-8 -translate-y-1/2 items-center rounded-md px-2.5 text-[13px] font-medium text-pz-muted hover:bg-pz-soft hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent',
  fieldRow: 'flex items-center justify-between gap-3',
  link: 'cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
  primary: `${pz.primary} min-h-11 w-full`,
  /** Botão principal do tamanho do texto (navegação do cadastro). */
  action: `${pz.primary} min-h-11`,
  secondary: `${pz.secondary} min-h-11`,
  textButton,
  error: 'rounded-lg bg-pz-danger-soft p-3 text-[13px] leading-relaxed text-pz-danger',
  success: 'rounded-lg bg-pz-success-soft p-3 text-[13px] leading-relaxed text-pz-success',
  note: 'rounded-lg bg-pz-soft p-3 text-[13px] leading-relaxed text-pz-ink',
  hint: pz.hint,
  back: 'm-0 text-center',
  footer:
    'm-0 text-center text-[13px] text-pz-muted [&_a]:font-medium [&_a]:text-pz-ink [&_a]:underline [&_a]:underline-offset-4',
} as const;
