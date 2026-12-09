import { Badge, cx } from '../components';

export type ProfessionalCard = {
  id: number;
  name: string;
  color: string;
  credential: string;
  active: boolean;
  days: string;
  hours: string;
  services: string;
  roles?: string[];
  showSchedule?: boolean;
  /** Ligação da agenda do Google da pessoa; ausente quando o Google não está disponível. */
  google?: { status: 'connected' | 'needs_reconnect' | 'disconnected'; account: string | null };
};

const action =
  'inline-flex min-h-8 items-center rounded-lg px-2.5 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

export type ProfessionalCardsActions = {
  onEdit?: (id: number, opener: HTMLButtonElement) => void;
  onToggle?: (id: number, nextActive: boolean) => void;
  onDelete?: (id: number) => void;
  onGoogleConnect?: (id: number) => void;
  onGoogleDisconnect?: (id: number, opener: HTMLButtonElement) => void;
};

function GoogleRow({
  item,
  actions,
}: {
  item: ProfessionalCard;
  actions?: ProfessionalCardsActions;
}) {
  const google = item.google;
  if (!google) return null;
  const connected = google.status === 'connected';
  return (
    <div
      class="flex flex-wrap items-center justify-between gap-2 text-[13px]"
      data-prof-google={item.id}
    >
      <span class={connected ? 'text-pz-ink' : 'text-pz-muted'}>
        {connected
          ? `Google: ${google.account ?? 'conta ligada'}`
          : google.status === 'needs_reconnect'
            ? 'O Google pediu para entrar de novo.'
            : 'Agenda do Google não conectada.'}
      </span>
      {connected ? (
        <button
          type="button"
          onClick={(event) => actions?.onGoogleDisconnect?.(item.id, event.currentTarget)}
          class={cx(action, 'text-pz-muted hover:bg-pz-soft hover:text-pz-ink')}
        >
          Desconectar Google
        </button>
      ) : (
        <button
          type="button"
          onClick={() => actions?.onGoogleConnect?.(item.id)}
          class={cx(action, 'border border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft')}
        >
          {google.status === 'needs_reconnect'
            ? 'Entrar de novo no Google'
            : 'Conectar Google Agenda'}
        </button>
      )}
    </div>
  );
}

/** Cartões da tela Profissionais. */
export function ProfessionalCards({
  items,
  actions,
}: {
  items: ProfessionalCard[];
  actions?: ProfessionalCardsActions;
}) {
  return (
    <>
      {items.map((item) => (
        <article
          key={item.id}
          class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-panel p-5"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-start gap-2.5">
              <span
                aria-hidden="true"
                class="mt-1.5 h-2.5 w-2.5 shrink-0 rotate-45 rounded-[2px]"
                style={{ background: item.color }}
              />
              <div class="min-w-0">
                <h3 class="m-0 break-words text-base font-semibold text-pz-ink">{item.name}</h3>
                {item.credential && <p class="m-0 text-[13px] text-pz-muted">{item.credential}</p>}
              </div>
            </div>
            <Badge tone={item.active ? 'success' : 'neutral'} marker>
              {item.active ? 'Ativo' : 'Pausado'}
            </Badge>
          </div>
          {item.roles && item.roles.length > 0 && (
            <div class="flex flex-wrap gap-1.5">
              {item.roles.map((role) => (
                <Badge key={role} tone="neutral">
                  {role}
                </Badge>
              ))}
            </div>
          )}
          {item.showSchedule !== false && (
            <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
              <dt class="text-pz-muted">Dias</dt>
              <dd class="m-0 text-pz-ink">{item.days}</dd>
              <dt class="text-pz-muted">Horário</dt>
              <dd class="m-0 tabular-nums text-pz-ink">{item.hours}</dd>
              <dt class="text-pz-muted">Serviços</dt>
              <dd class="m-0 text-pz-ink">{item.services}</dd>
            </dl>
          )}
          {item.showSchedule !== false && <GoogleRow item={item} actions={actions} />}
          <div class="flex flex-wrap items-center gap-1.5 border-t border-pz-line pt-3">
            <button
              type="button"
              id={`editProfessional-${item.id}`}
              data-prof-action="edit"
              data-prof-id={item.id}
              onClick={(event) => actions?.onEdit?.(item.id, event.currentTarget)}
              class={cx(
                action,
                'border border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft',
              )}
            >
              Editar
            </button>
            <button
              type="button"
              data-prof-action="toggle"
              data-prof-id={item.id}
              data-prof-next={String(!item.active)}
              onClick={() => actions?.onToggle?.(item.id, !item.active)}
              class={cx(action, 'text-pz-ink hover:bg-pz-soft')}
            >
              {item.active ? 'Pausar' : 'Reativar'}
            </button>
            <button
              type="button"
              data-prof-action="delete"
              data-prof-id={item.id}
              onClick={() => actions?.onDelete?.(item.id)}
              class={cx(
                action,
                'ml-auto text-pz-muted hover:bg-pz-danger-soft hover:text-pz-danger',
              )}
            >
              Excluir
            </button>
          </div>
        </article>
      ))}
    </>
  );
}
