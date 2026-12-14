import type { ManagedConnectionBinding } from '../../channels/core/connection-contract';
import { pz } from '../../shared/pz-classes';
import { cx } from '../components/cx';
import { PazoIcon } from '../components/pazo-icon';
import type { InstagramLogin } from './instagram-settings';

export type ManagedConnectionItem = {
  id: number;
  channel: 'whatsapp' | 'instagram';
  label: string;
  externalAccountId: string;
  status: 'connected' | 'disconnected' | 'error';
  healthStatus: string;
  connectionVersion: number;
  aiEnabled: boolean;
  aiVersion: number;
  attendanceId: ManagedConnectionBinding['attendanceId'];
  profileName?: ManagedConnectionBinding['profileName'];
  bindingRevision?: ManagedConnectionBinding['bindingRevision'];
};

export type ConnectionsListActions = {
  onAddWhatsApp: () => void;
  onAddInstagram: (login: InstagramLogin) => void;
  onReconnect: (item: ManagedConnectionItem) => void;
  onDisconnect: (item: ManagedConnectionItem, opener: HTMLButtonElement) => void;
};

function healthBadge(item: ManagedConnectionItem) {
  if (
    item.status === 'connected' &&
    item.healthStatus !== 'disconnected' &&
    item.healthStatus !== 'error'
  ) {
    return { label: 'Conectado', cls: 'bg-pz-success-soft text-pz-success' };
  }
  if (
    item.status === 'error' ||
    item.healthStatus === 'disconnected' ||
    item.healthStatus === 'error'
  ) {
    return { label: 'Requer atenção', cls: 'bg-pz-attention-soft text-pz-attention' };
  }
  return { label: 'Desconectado', cls: 'bg-pz-soft text-pz-muted' };
}

function ChannelGroup({
  title,
  channel,
  items,
  canManage,
  busy,
  onAdd,
  addLabel,
  actions,
}: {
  title: string;
  channel: 'whatsapp' | 'instagram';
  items: ManagedConnectionItem[];
  canManage: boolean;
  busy: boolean;
  onAdd: () => void;
  addLabel: string;
  actions: ConnectionsListActions;
}) {
  if (!items.length) return null;
  return (
    <div class={`${pz.panel} flex flex-col gap-3 p-4`} data-connections-group={channel}>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <PazoIcon
            name={channel}
            class={cx(
              'h-4 w-4 shrink-0',
              channel === 'whatsapp' ? 'text-pz-whatsapp' : 'text-pz-instagram',
            )}
          />
          <h3 class="m-0 text-sm font-semibold text-pz-ink">
            {title} ({items.length})
          </h3>
        </div>
        {canManage && (
          <button
            type="button"
            data-add-connection={channel}
            class={pz.secondary}
            disabled={busy}
            onClick={onAdd}
          >
            {addLabel}
          </button>
        )}
      </div>
      <ul class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
        {items.map((item) => {
          const badge = healthBadge(item);
          return (
            <li
              key={item.id}
              data-connection-row={item.id}
              class="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
            >
              <div class="flex min-w-0 flex-col gap-0.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-sm font-semibold text-pz-ink">{item.label}</span>
                  <span
                    class={cx(
                      'inline-flex h-[22px] items-center rounded px-2 text-xs font-medium',
                      badge.cls,
                    )}
                  >
                    {badge.label}
                  </span>
                  {item.status === 'connected' && (
                    <span
                      class={cx(
                        'inline-flex h-[22px] items-center rounded px-2 text-xs font-medium',
                        item.aiEnabled
                          ? 'bg-pz-accent-soft text-pz-accent'
                          : 'bg-pz-soft text-pz-muted',
                      )}
                    >
                      {item.aiEnabled ? 'IA ligada' : 'IA pausada'}
                    </span>
                  )}
                </div>
                <span class="text-[13px] text-pz-muted">
                  Atendimento:{' '}
                  {item.profileName ||
                    (item.attendanceId ? 'Personalizado' : 'Ainda sem atendimento')}
                </span>
              </div>
              {canManage && (
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-reconnect-connection={item.id}
                    class={pz.secondary}
                    disabled={busy}
                    onClick={() => actions.onReconnect(item)}
                  >
                    Reconectar
                  </button>
                  {item.status !== 'disconnected' && (
                    <button
                      type="button"
                      data-disconnect-connection={item.id}
                      class={pz.secondary}
                      disabled={busy}
                      onClick={(event) => actions.onDisconnect(item, event.currentTarget)}
                    >
                      Desconectar
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Lista agrupada de números WhatsApp e perfis Instagram do negócio. */
export function ConnectionsListPanel({
  connections,
  canManage,
  busy,
  actions,
}: {
  connections: ManagedConnectionItem[];
  canManage: boolean;
  busy: boolean;
  actions: ConnectionsListActions;
}) {
  const active = connections.filter((c) => c.status !== 'disconnected');
  if (!active.length) return null;
  const whatsapp = active.filter((c) => c.channel === 'whatsapp');
  const instagram = active.filter((c) => c.channel === 'instagram');
  return (
    <div class="flex flex-col gap-3" data-connections-list>
      <ChannelGroup
        title="Números de WhatsApp"
        channel="whatsapp"
        items={whatsapp}
        canManage={canManage}
        busy={busy}
        addLabel="Adicionar WhatsApp"
        onAdd={actions.onAddWhatsApp}
        actions={actions}
      />
      <ChannelGroup
        title="Contas do Instagram"
        channel="instagram"
        items={instagram}
        canManage={canManage}
        busy={busy}
        addLabel="Adicionar Instagram"
        onAdd={() => actions.onAddInstagram('facebook')}
        actions={actions}
      />
    </div>
  );
}
