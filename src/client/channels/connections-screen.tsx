import type { InstagramLogin } from '../../channels/instagram/instagram-connect-contract';
import type { ManagedConnection } from '../../channels/core/connection-contract';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { trackingWebhookEvents } from '../../crm/tracking-contract';
import { pz } from '../../shared/pz-classes';
import { getClientVertical, type VerticalId } from '../../shared/vertical-contract';
import { cx } from '../components/cx';
import { PazoIcon } from '../components/pazo-icon';
import { type HookAction, TrackingHooks } from '../tracking/tracking-lists';
import { ConnectionsListPanel, type ConnectionsListActions } from './connections-list-panel';
import type { ConnectionsWebhooksState, WebhookEditorState } from './connections-webhooks';
import { IntegrationsCards } from './integrations-cards';
import type { IntegrationsActions, IntegrationsState } from './integrations-panel';
import { InstagramSettings, type InstagramSettingsState } from './instagram-settings';
import { WhatsAppSettings, type WhatsAppSettingsState } from './whatsapp-settings';
import type { WhatsAppConnectOptions, WhatsAppDisconnectTarget } from './whatsapp-connect';
import type { InstagramConnectOptions, InstagramDisconnectTarget } from './instagram-connect';

export type ConnectionDetailChannel = 'whatsapp' | 'instagram' | null;

export type ConnectionsScreenProps = {
  vertical: VerticalId;
  activeChannel: ConnectionDetailChannel;
  whatsapp: WhatsAppSettingsState;
  instagram: InstagramSettingsState;
  connections?: ManagedConnection[];
  canManage?: boolean;
  connectionListActions?: ConnectionsListActions;
  webhooks: ConnectionsWebhooksState;
  integrations: IntegrationsState;
  integrationActions: IntegrationsActions;
  onSelectChannel: (channel: ConnectionDetailChannel) => void;
  whatsappActions: {
    onConnect: (options?: WhatsAppConnectOptions) => void;
    onDisconnect: (opener: HTMLButtonElement, target?: WhatsAppDisconnectTarget) => void;
    onOpenPin: () => void;
    onClosePin: () => void;
    onPinPassword: (password: string) => void;
    onDemo: () => void;
  };
  instagramActions: {
    onConnect: (login: InstagramLogin, options?: InstagramConnectOptions) => void;
    onDisconnect: (opener: HTMLButtonElement, target?: InstagramDisconnectTarget) => void;
  };
  webhookActions: {
    onNew: () => void;
    onClose: () => void;
    onChange: (update: Partial<WebhookEditorState>) => void;
    onSave: () => void;
    onAction: (action: HookAction, id: string, opener: HTMLButtonElement) => void;
  };
};

const webhookEventLabels: Record<(typeof trackingWebhookEvents)[number], string> = {
  'lead.created': 'Novo contato',
  'ai.handoff': 'Conversa passada para a equipe',
  'appointment.created': 'Horário marcado',
  'appointment.confirmed': 'Horário confirmado',
  'conversion.recorded': 'Venda confirmada',
};

function badgeTone(connected: boolean, attention: boolean) {
  if (connected && !attention) return 'bg-pz-success-soft text-pz-success';
  if (attention) return 'bg-pz-attention-soft text-pz-attention';
  return 'bg-pz-soft text-pz-muted';
}

function whatsappBadge(state: WhatsAppSettingsState) {
  if (state.connected && !state.pending) return { label: 'Conectado', attention: false };
  if (state.pending) return { label: 'Atenção', attention: true };
  return { label: 'Não conectado', attention: false };
}

function instagramBadge(state: InstagramSettingsState) {
  if (state.connected) return { label: 'Conectado', attention: false };
  if (state.status.toLowerCase().includes('reconex')) return { label: 'Atenção', attention: true };
  return { label: 'Não conectado', attention: false };
}

export function ConnectionsScreen(props: ConnectionsScreenProps) {
  const { vertical, activeChannel, whatsapp, instagram, webhooks } = props;
  const suggestedIntegrations = getClientVertical(vertical).suggestedIntegrations;
  const waStatus = whatsappBadge(whatsapp);
  const igStatus = instagramBadge(instagram);
  const nameInput = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (webhooks.editor) nameInput.current?.focus();
  }, [webhooks.editor?.id, Boolean(webhooks.editor)]);

  return (
    <div class="flex flex-col gap-6" id="connectionsPage">
      <section class="flex flex-col gap-3" aria-labelledby="connectionsChannelsHeading">
        <h2 id="connectionsChannelsHeading" class="m-0 text-base font-semibold text-pz-ink">
          Canais de atendimento
        </h2>
        <div class="grid gap-3 sm:grid-cols-2">
          <article
            id="connectionCardWhatsapp"
            class={cx(
              pz.panel,
              'flex flex-col justify-between gap-4 p-5 transition-colors',
              activeChannel === 'whatsapp' && 'border-pz-primary ring-1 ring-pz-primary',
            )}
          >
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-2.5">
                <PazoIcon name="whatsapp" class="h-5 w-5 shrink-0 text-pz-whatsapp" />
                <div>
                  <h3 class="m-0 text-sm font-semibold text-pz-ink">WhatsApp</h3>
                  <p class="m-0 mt-0.5 text-[13px] text-pz-muted">{whatsapp.connection}</p>
                </div>
              </div>
              <span
                class={cx(
                  'inline-flex h-[22px] shrink-0 items-center rounded px-2 text-xs font-medium',
                  badgeTone(whatsapp.connected, waStatus.attention),
                )}
              >
                {waStatus.label}
              </span>
            </div>
            <div class="flex justify-end">
              <button
                type="button"
                id="btnOpenWhatsappConnection"
                class={activeChannel === 'whatsapp' ? pz.primary : pz.secondary}
                aria-expanded={activeChannel === 'whatsapp'}
                aria-label={
                  activeChannel === 'whatsapp'
                    ? 'Fechar detalhes do WhatsApp'
                    : whatsapp.connected
                      ? 'Gerenciar WhatsApp'
                      : 'Conectar WhatsApp'
                }
                onClick={() =>
                  props.onSelectChannel(activeChannel === 'whatsapp' ? null : 'whatsapp')
                }
              >
                {activeChannel === 'whatsapp'
                  ? 'Fechar detalhes'
                  : whatsapp.connected
                    ? 'Gerenciar'
                    : 'Conectar'}
              </button>
            </div>
          </article>

          <article
            id="connectionCardInstagram"
            class={cx(
              pz.panel,
              'flex flex-col justify-between gap-4 p-5 transition-colors',
              activeChannel === 'instagram' && 'border-pz-primary ring-1 ring-pz-primary',
            )}
          >
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-2.5">
                <PazoIcon name="instagram" class="h-5 w-5 shrink-0 text-pz-instagram" />
                <div>
                  <h3 class="m-0 text-sm font-semibold text-pz-ink">Instagram</h3>
                  <p class="m-0 mt-0.5 text-[13px] text-pz-muted">{instagram.status}</p>
                </div>
              </div>
              <span
                class={cx(
                  'inline-flex h-[22px] shrink-0 items-center rounded px-2 text-xs font-medium',
                  badgeTone(instagram.connected, igStatus.attention),
                )}
              >
                {igStatus.label}
              </span>
            </div>
            <div class="flex justify-end">
              <button
                type="button"
                id="btnOpenInstagramConnection"
                class={activeChannel === 'instagram' ? pz.primary : pz.secondary}
                aria-expanded={activeChannel === 'instagram'}
                aria-label={
                  activeChannel === 'instagram'
                    ? 'Fechar detalhes do Instagram'
                    : instagram.connected
                      ? 'Gerenciar Instagram'
                      : 'Conectar Instagram'
                }
                onClick={() =>
                  props.onSelectChannel(activeChannel === 'instagram' ? null : 'instagram')
                }
              >
                {activeChannel === 'instagram'
                  ? 'Fechar detalhes'
                  : instagram.connected
                    ? 'Gerenciar'
                    : 'Conectar'}
              </button>
            </div>
          </article>
        </div>

        {activeChannel === 'whatsapp' && (
          <div id="whatsappConnectionDetail">
            <WhatsAppSettings state={whatsapp} {...props.whatsappActions} />
          </div>
        )}
        {activeChannel === 'instagram' && (
          <div id="instagramConnectionDetail">
            <InstagramSettings state={instagram} {...props.instagramActions} />
          </div>
        )}
        {props.connections && props.connectionListActions && (
          <ConnectionsListPanel
            connections={props.connections}
            canManage={props.canManage !== false}
            busy={whatsapp.busy || instagram.busy}
            actions={props.connectionListActions}
          />
        )}
      </section>

      <IntegrationsCards
        state={props.integrations}
        suggested={suggestedIntegrations}
        actions={props.integrationActions}
      />

      <details
        id="connectionsAdvancedWebhooks"
        class={`${pz.panel} p-5`}
        open={Boolean(webhooks.editor) || webhooks.webhooks.length > 0}
      >
        <summary class="cursor-pointer list-none text-sm font-semibold text-pz-ink">
          Avançado · Webhooks{webhooks.webhooks.length ? ` (${webhooks.webhooks.length})` : ''}
        </summary>
        <div class="mt-4 flex flex-col gap-4 border-t border-pz-line pt-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class={pz.hint}>
              Avise outra ferramenta automaticamente quando algo acontecer por aqui.
            </p>
            <button
              type="button"
              id="trackingNewHook"
              class={pz.secondary}
              disabled={webhooks.webhooks.length >= 5 || webhooks.busy}
              onClick={props.webhookActions.onNew}
            >
              Novo webhook
            </button>
          </div>
          {webhooks.status && (
            <p id="connectionsWebhookStatus" role="status" class={pz.hint}>
              {webhooks.status}
            </p>
          )}
          <div id="trackingHooksList" class="flex flex-col gap-2">
            <TrackingHooks
              hooks={webhooks.webhooks}
              busy={webhooks.busyKeys}
              onAction={(action, id, opener) => props.webhookActions.onAction(action, id, opener)}
            />
          </div>
          <form
            id="trackingHookForm"
            hidden={!webhooks.editor}
            class="flex flex-col gap-4 border-t border-pz-line pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              props.webhookActions.onSave();
            }}
          >
            {webhooks.editor && (
              <>
                <div class="grid gap-3 sm:grid-cols-2">
                  <label class={pz.field}>
                    Nome
                    <input
                      ref={nameInput}
                      name="name"
                      type="text"
                      required
                      maxLength={80}
                      value={webhooks.editor.name}
                      onInput={(e) =>
                        props.webhookActions.onChange({ name: e.currentTarget.value })
                      }
                      class={pz.control}
                    />
                  </label>
                  <label class={pz.field}>
                    Endereço (URL)
                    <input
                      name="url"
                      type="url"
                      required
                      maxLength={500}
                      placeholder="https://..."
                      value={webhooks.editor.url}
                      onInput={(e) => props.webhookActions.onChange({ url: e.currentTarget.value })}
                      class={pz.control}
                    />
                  </label>
                </div>
                <label class={pz.field}>
                  Segredo de assinatura (opcional)
                  <input
                    name="secret"
                    type="password"
                    maxLength={256}
                    autoComplete="off"
                    placeholder={
                      webhooks.editor.hasSecret
                        ? 'Já definido (deixe em branco para manter)'
                        : 'Opcional'
                    }
                    value={webhooks.editor.secret}
                    onInput={(e) =>
                      props.webhookActions.onChange({ secret: e.currentTarget.value })
                    }
                    class={pz.control}
                  />
                </label>
                <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
                  <legend class="mb-2 p-0 text-sm font-semibold text-pz-ink">Quando avisar?</legend>
                  <div class="grid gap-2 sm:grid-cols-2">
                    {trackingWebhookEvents.map((event) => (
                      <label
                        key={event}
                        class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink"
                      >
                        <input
                          type="checkbox"
                          value={event}
                          class={pz.checkbox}
                          checked={webhooks.editor?.events.includes(event) ?? false}
                          onChange={(e) => {
                            const current = webhooks.editor;
                            if (!current) return;
                            props.webhookActions.onChange({
                              events: e.currentTarget.checked
                                ? [...current.events, event]
                                : current.events.filter((item) => item !== event),
                            });
                          }}
                        />{' '}
                        {webhookEventLabels[event]}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div class="flex gap-2">
                  <button type="submit" disabled={webhooks.busy} class={pz.primary}>
                    Salvar webhook
                  </button>
                  <button
                    type="button"
                    id="trackingCancelHook"
                    class={pz.secondary}
                    onClick={props.webhookActions.onClose}
                  >
                    Cancelar
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      </details>
    </div>
  );
}
