import { cx } from './cx';

export type AvatarTone = 'neutral' | 'panel' | 'ai' | 'whatsapp' | 'instagram';

const tones: Record<AvatarTone, string> = {
  neutral: 'bg-pz-soft text-pz-ink',
  /** Direto no fundo da tela ou em linha que escurece sob o mouse. */
  panel: 'border border-pz-line bg-pz-panel text-pz-ink',
  ai: 'bg-pz-accent-soft text-pz-accent',
  whatsapp: 'bg-pz-whatsapp-soft text-pz-whatsapp',
  instagram: 'bg-pz-instagram-soft text-pz-instagram',
};

/** Até duas iniciais do nome, em maiúsculas. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  const last = words[words.length - 1] ?? '';
  const letters = words.length > 1 ? first.slice(0, 1) + last.slice(0, 1) : first.slice(0, 2);
  return letters.toLocaleUpperCase('pt-BR') || '?';
}

/** Avatar em losango, a forma da logo do Pazo. As iniciais ficam retas. */
export function Avatar({
  name,
  tone = 'neutral',
  size = 36,
}: {
  name: string;
  tone?: AvatarTone;
  size?: number;
}) {
  return (
    <span
      role="img"
      aria-label={name}
      class={cx(
        'inline-flex shrink-0 rotate-45 items-center justify-center rounded-[30%] font-pz font-semibold',
        tones[tone],
      )}
      style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.36)}px` }}
    >
      <span class="-rotate-45" aria-hidden="true">
        {initials(name)}
      </span>
    </span>
  );
}
