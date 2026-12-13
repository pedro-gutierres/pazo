import { Avatar, Badge, type BadgeTone, cx } from '../components';

export type ConversationRow = {
  id: string;
  name: string;
  time: string;
  preview: string;
  outgoing: boolean;
  status: { label: string; tone: BadgeTone };
  campaign?: string;
  accountLabel?: string;
  selected: boolean;
};
export type ImportedContactRow = { id: string; name: string; phone?: string };
export type ConversationListState = {
  status: 'loading' | 'error' | 'ready';
  rows: ConversationRow[];
  contacts: ImportedContactRow[];
  searching?: boolean;
};
export type ConversationListActions = {
  onSelect: (id: string) => void;
  onOpenContact: (id: string) => void;
};

function Row({ row, onSelect }: { row: ConversationRow; onSelect: (id: string) => void }) {
  return (
    <li>
      <button
        type="button"
        data-chat-id={row.id}
        aria-current={row.selected ? 'true' : undefined}
        onClick={() => onSelect(row.id)}
        class={cx(
          'relative flex w-full items-center gap-3 px-4 py-3 text-left transition-colors',
          'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pz-accent',
          row.selected ? 'bg-pz-soft' : 'hover:bg-pz-soft/60',
        )}
      >
        {row.selected && (
          <span
            aria-hidden="true"
            class="absolute inset-y-2 left-0 w-[3px] rounded-r bg-pz-accent"
          />
        )}
        <Avatar name={row.name} size={34} />
        <span class="flex min-w-0 flex-1 flex-col gap-1">
          <span class="flex items-baseline justify-between gap-2">
            <span class="truncate text-sm font-semibold text-pz-ink">{row.name}</span>
            <span class="shrink-0 text-[11px] tabular-nums text-pz-muted">{row.time}</span>
          </span>
          <span class="truncate text-[13px] text-pz-muted">
            {row.outgoing && <span class="text-pz-ink">Você: </span>}
            {row.preview}
          </span>
          <span class="flex min-w-0 items-center gap-1.5">
            <Badge tone={row.status.tone} marker>
              {row.status.label}
            </Badge>
            {row.accountLabel && (
              <span
                data-chat-row-account={row.id}
                class="truncate rounded bg-pz-soft px-2 py-0.5 text-[11px] font-medium text-pz-ink"
              >
                {row.accountLabel}
              </span>
            )}
            {row.campaign && (
              <span class="truncate rounded bg-pz-soft px-2 py-0.5 text-[11px] font-medium text-pz-muted">
                {row.campaign}
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

/** Lista de conversas do canal, com os contatos importados que ainda não conversaram. */
export function ConversationList({
  state,
  actions,
}: {
  state: ConversationListState;
  actions: ConversationListActions;
}) {
  if (state.status !== 'ready')
    return (
      <p
        role={state.status === 'error' ? 'alert' : 'status'}
        class={cx(
          'm-0 p-8 text-center text-[13px]',
          state.status === 'error' ? 'text-pz-danger' : 'text-pz-muted',
        )}
      >
        {state.status === 'error'
          ? 'Não consegui atualizar as conversas agora. Tentando reconectar…'
          : 'Atualizando conversas…'}
      </p>
    );
  if (!state.rows.length && !state.contacts.length)
    return (
      <p class="m-0 p-8 text-center text-[13px] leading-relaxed text-pz-muted">
        {state.searching
          ? 'Nenhuma conversa encontrada.'
          : 'Nenhuma conversa ainda. Quando um cliente mandar mensagem no canal conectado, ela aparece aqui.'}
      </p>
    );
  return (
    <>
      <ul class="m-0 flex list-none flex-col divide-y divide-pz-line p-0" aria-label="Conversas">
        {state.rows.map((row) => (
          <Row key={row.id} row={row} onSelect={actions.onSelect} />
        ))}
      </ul>
      {state.contacts.length > 0 && (
        <section class="border-t border-pz-line">
          <h3 class="m-0 px-4 pb-1 pt-3 text-[12px] font-semibold text-pz-muted">
            Contatos do WhatsApp
          </h3>
          <ul class="m-0 list-none p-0">
            {state.contacts.map((contact) => (
              <li key={contact.id}>
                <button
                  type="button"
                  data-imported-contact={contact.id}
                  onClick={() => actions.onOpenContact(contact.id)}
                  class="flex w-full flex-col px-4 py-2.5 text-left text-sm text-pz-ink hover:bg-pz-soft/60 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pz-accent"
                >
                  {contact.name}
                  {contact.phone && <span class="text-[12px] text-pz-muted">{contact.phone}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
