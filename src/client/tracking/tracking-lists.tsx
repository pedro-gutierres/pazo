import { Badge, type BadgeTone, cx } from '../components';

export type HookAction = 'edit' | 'toggle' | 'test' | 'delete';

export type HookCard = { id: string; name: string; url: string; active: boolean; events: string[] };

const action =
  'inline-flex min-h-8 items-center rounded-lg px-2.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

/** Webhooks cadastrados; cada ação devolve o botão para quem trata o clique desabilitá-lo. */
export function TrackingHooks({
  hooks,
  busy,
  onAction,
}: {
  hooks: HookCard[];
  busy?: ReadonlySet<string>;
  onAction: (kind: HookAction, id: string, button: HTMLButtonElement) => void;
}) {
  if (!hooks.length)
    return <p class="m-0 text-[13px] text-pz-muted">Nenhum webhook configurado.</p>;
  const button = (kind: HookAction, id: string, label: string, tone = 'secondary') => (
    <button
      type="button"
      disabled={busy?.has(kind + id)}
      onClick={(event) => onAction(kind, id, event.currentTarget)}
      class={cx(
        action,
        tone === 'danger'
          ? 'ml-auto text-pz-muted hover:bg-pz-danger-soft hover:text-pz-danger'
          : 'border border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft',
      )}
    >
      {label}
    </button>
  );
  return (
    <>
      {hooks.map((hook) => (
        <article key={hook.id} class="flex flex-col gap-2 rounded-lg border border-pz-line p-4">
          <div class="flex items-start justify-between gap-2">
            <h3 class="m-0 text-sm font-semibold text-pz-ink">{hook.name}</h3>
            <Badge tone={hook.active ? 'success' : 'neutral'} marker>
              {hook.active ? 'Ativo' : 'Pausado'}
            </Badge>
          </div>
          <p class="m-0 break-all text-[12px] text-pz-muted">{hook.url}</p>
          <p class="m-0 text-[12px] text-pz-ink">{hook.events.join(', ')}</p>
          <div class="flex flex-wrap items-center gap-1.5 border-t border-pz-line pt-3">
            {button('edit', hook.id, 'Editar')}
            {button('toggle', hook.id, hook.active ? 'Pausar' : 'Ativar')}
            {button('test', hook.id, 'Enviar teste')}
            {button('delete', hook.id, 'Excluir', 'danger')}
          </div>
        </article>
      ))}
    </>
  );
}

export type DeliveryRow = {
  key: string;
  when: string;
  target: string;
  channel: string;
  event: string;
  status: 'pending' | 'failed' | 'sent';
  http: string;
  details: string;
};

const statuses: Record<DeliveryRow['status'], { label: string; tone: BadgeTone }> = {
  pending: { label: 'Pendente', tone: 'attention' },
  failed: { label: 'Falhou', tone: 'danger' },
  sent: { label: 'Enviado', tone: 'success' },
};

/** Linhas do histórico de disparos. */
export function DeliveryRows({ rows }: { rows: DeliveryRow[] }) {
  return (
    <>
      {rows.map((row) => (
        <tr key={row.key} class="align-top">
          <td class="whitespace-nowrap px-3 py-2.5 tabular-nums">{row.when}</td>
          <td class="break-words px-3 py-2.5">{row.target}</td>
          <td class="px-3 py-2.5">{row.channel}</td>
          <td class="break-words px-3 py-2.5">{row.event}</td>
          <td class="px-3 py-2.5">
            <Badge tone={statuses[row.status].tone} marker>
              {statuses[row.status].label}
            </Badge>
          </td>
          <td class="px-3 py-2.5 tabular-nums">{row.http}</td>
          <td class="break-words px-3 py-2.5 text-pz-muted">{row.details}</td>
        </tr>
      ))}
    </>
  );
}
