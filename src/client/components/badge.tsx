import type { ComponentChildren } from 'preact';
import { cx } from './cx';
import { Diamond } from './diamond';

export type BadgeTone =
  | 'ai'
  | 'attention'
  | 'success'
  | 'danger'
  | 'neutral'
  | 'whatsapp'
  | 'instagram';

const tones: Record<BadgeTone, string> = {
  ai: 'bg-pz-accent-soft text-pz-accent',
  attention: 'bg-pz-attention-soft text-pz-attention',
  success: 'bg-pz-success-soft text-pz-success',
  danger: 'bg-pz-danger-soft text-pz-danger',
  neutral: 'bg-pz-soft text-pz-muted',
  whatsapp: 'bg-pz-whatsapp-soft text-pz-whatsapp',
  instagram: 'bg-pz-instagram-soft text-pz-instagram',
};

/** Etiqueta curta. Com `marker`, mostra o losango antes do texto (para estados). */
export function Badge({
  tone = 'neutral',
  marker = false,
  children,
}: {
  tone?: BadgeTone;
  marker?: boolean;
  children: ComponentChildren;
}) {
  return (
    <span
      class={cx(
        'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded px-2 font-pz text-xs font-medium',
        tones[tone],
      )}
    >
      {marker && <Diamond class={tone === 'attention' ? 'text-pz-attention-mark' : undefined} />}
      {children}
    </span>
  );
}
