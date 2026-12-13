import { useLayoutEffect, useRef } from 'preact/hooks';
import type { CapiEvents, MetaChannel, MetaChannelState } from '../../crm/tracking-contract';
import { pz } from '../../shared/pz-classes';
import { Badge, type BadgeTone, Button, PartialListNote } from '../components';
import { DeliveryRows } from './tracking-lists';
import type { TrackingModel } from './tracking-model';

const card = pz.panel + ' flex flex-col gap-4 p-5';
const h2 = 'm-0 text-base font-semibold text-pz-ink';
const h3 = 'm-0 text-sm font-semibold text-pz-ink';
const check = 'inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink';

const channelNames: Record<MetaChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
};

const capiEvents: [keyof CapiEvents, string][] = [
  ['lead_on_ad_message', 'Quando alguém chama pelo anúncio'],
  ['qualified_on_handoff', 'Quando a conversa passa para a equipe'],
  ['schedule_on_appointment', 'Quando marca um horário'],
  ['purchase_manual', 'Quando você registra uma venda'],
];

const ruleFields = [
  ['matchText', 'Frase ou código', 200],
  ['sourceLabel', 'Origem', 100],
  ['campaignLabel', 'Campanha', 100],
] as const;

function channelLine(
  channel: MetaChannel,
  { status }: MetaChannelState,
  customPixel: boolean,
): { text: string; badge: string; tone: BadgeTone; action?: string } {
  const name = channelNames[channel];
  if (status === 'off') return { text: 'Desligado.', badge: 'Desligado', tone: 'neutral' };
  if (status === 'not_connected')
    return {
      text: `Conecte o ${name} para mandar os eventos.`,
      badge: 'Falta conectar',
      tone: 'neutral',
      action: 'Conectar',
    };
  if (status === 'needs_reconnect')
    return {
      text: `Reconecte o ${name} para voltar a mandar os eventos.`,
      badge: 'Falta reconectar',
      tone: 'attention',
      action: 'Reconectar',
    };
  return {
    text: customPixel
      ? 'Mandando os eventos para o seu pixel.'
      : 'Mandando os eventos para a Meta.',
    badge: 'Ligado',
    tone: 'success',
  };
}

export function TrackingScreen({ model }: { model: TrackingModel }) {
  const { state, render } = model;
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (state.testOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!state.testOpen && dialog.current?.open) dialog.current.close();
  }, [state.testOpen]);
  const loading = state.busy.has('load');
  return (
    <>
      <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
        <p id="trackingStatus" role="status" class={pz.hint + ' empty:hidden'}>
          {loading ? state.status : ''}
        </p>
        <section class={card} aria-labelledby="trackingMetaHeading">
          <h2 id="trackingMetaHeading" class={h2}>
            Seus anúncios na Meta
          </h2>
          <p class={pz.hint}>
            Quando alguém chega por um anúncio do Facebook ou do Instagram e vira cliente, eu mando
            os eventos para a Meta. Assim seus anúncios aprendem a achar mais gente assim.
          </p>
          <ul id="trackingChannels" class="m-0 flex list-none flex-col gap-2 p-0">
            {(['whatsapp', 'instagram'] as const).map((channel) => {
              const current = state.channels[channel];
              const line = channelLine(channel, current, Boolean(state.customPixel));
              const flag =
                channel === 'whatsapp' ? 'meta_whatsapp_enabled' : 'meta_instagram_enabled';
              const channelConns = state.connections.filter((c) => c.channel === channel);
              return (
                <li
                  key={channel}
                  data-channel={channel}
                  class="flex flex-col gap-3 rounded-lg border border-pz-line p-4"
                >
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <div class="flex min-w-0 flex-col gap-1">
                      <span class="flex items-center gap-2">
                        <span class={h3}>{channelNames[channel]}</span>
                        <Badge tone={line.tone} marker>
                          {line.badge}
                        </Badge>
                      </span>
                      <span class={pz.hint}>{line.text}</span>
                    </div>
                    <div class="flex items-center gap-3">
                      {line.action && (
                        <button
                          type="button"
                          class={pz.secondary}
                          onClick={() => model.openConnection(channel)}
                        >
                          {line.action}
                        </button>
                      )}
                      {current.status !== 'not_connected' && channelConns.length <= 1 && (
                        <label class={check}>
                          <input
                            type="checkbox"
                            name={flag}
                            role="switch"
                            class="pz-switch"
                            checked={current.enabled}
                            aria-checked={current.enabled}
                            disabled={loading || state.busy.has('channel-' + channel)}
                            onChange={(e) =>
                              void model.setChannel(channel, e.currentTarget.checked)
                            }
                          />
                          <span class="sr-only">Mandar eventos do {channelNames[channel]}</span>
                        </label>
                      )}
                    </div>
                  </div>
                  {channelConns.length > 1 && (
                    <ul class="m-0 flex list-none flex-col divide-y divide-pz-line border-t border-pz-line p-0 pt-2">
                      {channelConns.map((conn) => (
                        <li
                          key={conn.channel_account_id}
                          data-tracking-connection={conn.channel_account_id}
                          class="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-1 last:pb-0"
                        >
                          <span class="text-sm font-medium text-pz-ink">{conn.label}</span>
                          <label class={check}>
                            <input
                              type="checkbox"
                              role="switch"
                              class="pz-switch"
                              checked={conn.enabled}
                              aria-checked={conn.enabled}
                              disabled={
                                loading || state.busy.has('conn-' + conn.channel_account_id)
                              }
                              onChange={(e) =>
                                void model.setConnection(
                                  conn.channel_account_id,
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            <span class="sr-only">Mandar eventos de {conn.label}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <fieldset class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
            <legend class="mb-3 p-0 text-sm font-semibold text-pz-ink">Quais eventos mandar</legend>
            <div class="grid gap-2 sm:grid-cols-2">
              {capiEvents.map(([value, label]) => (
                <label key={value} class={check}>
                  <input
                    type="checkbox"
                    name={value}
                    class={pz.checkbox}
                    checked={state.capiEvents[value]}
                    disabled={loading || state.busy.has('event-' + value)}
                    onChange={(e) => void model.setEvent(value, e.currentTarget.checked)}
                  />{' '}
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <p
            id="trackingDoubleCount"
            hidden={
              !(state.capiEvents.lead_on_ad_message && state.capiEvents.schedule_on_appointment)
            }
            class={pz.notice}
          >
            Com “chama pelo anúncio” e “marca um horário” ligados, a Meta pode contar a mesma pessoa
            duas vezes.
          </p>
        </section>

        <section class={card} aria-labelledby="trackingRulesHeading">
          <h2 id="trackingRulesHeading" class={h2}>
            Saber de onde veio pela frase
          </h2>
          <p class={pz.hint}>
            Se a primeira mensagem tiver uma frase ou um código seu, eu anoto de onde a pessoa veio
            e qual campanha trouxe.
          </p>
          <form
            id="trackingRulesForm"
            onSubmit={(e) => {
              e.preventDefault();
              void model.saveRules();
            }}
            class="flex flex-col gap-3"
          >
            <div id="trackingRuleList" class="flex flex-col gap-3">
              {state.rules.map((rule) => (
                <div
                  key={rule.id}
                  data-rule-id={rule.id}
                  class="grid items-end gap-3 rounded-lg border border-pz-line p-4 sm:grid-cols-2 lg:grid-cols-4"
                >
                  {ruleFields.map(([key, label, max]) => (
                    <label key={key} class={pz.field}>
                      {label}
                      <input
                        name={key}
                        required
                        maxLength={max}
                        class={pz.control}
                        value={rule[key]}
                        onInput={(e) => {
                          rule[key] = e.currentTarget.value;
                        }}
                      />
                    </label>
                  ))}
                  <Button variant="ghost" onClick={() => model.removeRule(rule.id)}>
                    Remover
                  </Button>
                </div>
              ))}
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                id="trackingAddRule"
                onClick={() => void model.addRule()}
                disabled={state.rules.length >= 30}
                class={pz.secondary}
              >
                Adicionar frase
              </button>
              <button
                type="submit"
                disabled={state.busy.has('rules') || loading}
                class={pz.primary}
              >
                Salvar frases
              </button>
            </div>
          </form>
        </section>

        <section class={card} aria-labelledby="trackingDeliveriesHeading">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="trackingDeliveriesHeading" class={h2}>
              Eventos enviados
            </h2>
            <button
              type="button"
              id="trackingReloadLogs"
              onClick={() => void model.reloadLogs()}
              disabled={state.busy.has('logs')}
              class={pz.secondary}
            >
              Atualizar
            </button>
          </div>
          <PartialListNote
            shown={state.logs.length}
            total={state.logsTotal}
            rest="Os mais antigos não aparecem aqui."
          />
          <p id="trackingNoDeliveries" hidden={Boolean(state.logs.length)} class={pz.hint}>
            Nada ainda. Quando alguém chegar por um anúncio, aparece aqui.
          </p>
          <div
            class="overflow-x-auto rounded-lg border border-pz-line"
            id="trackingDeliveryTable"
            hidden={!state.logs.length}
          >
            <table class="w-full border-collapse text-left text-[13px] [&_th]:px-3 [&_th]:py-2.5 [&_th]:font-medium">
              <thead class="border-b border-pz-line bg-pz-soft text-[12px] text-pz-muted">
                <tr>
                  <th scope="col">Quando</th>
                  <th scope="col">Para</th>
                  <th scope="col">Canal</th>
                  <th scope="col">Evento</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Detalhes</th>
                </tr>
              </thead>
              <tbody id="trackingDeliveryList" class="divide-y divide-pz-line text-pz-ink">
                <DeliveryRows rows={state.logs} />
              </tbody>
            </table>
          </div>
        </section>

        <details id="trackingAdvanced" class={pz.panel + ' p-5'}>
          <summary class="cursor-pointer text-sm font-semibold text-pz-ink">Avançado</summary>
          <div class="mt-4 flex flex-col gap-6">
            <form
              id="trackingPixelForm"
              onSubmit={(e) => {
                e.preventDefault();
                void model.savePixel();
              }}
              class="flex flex-col gap-3"
            >
              <h3 class={h3}>Usar meu próprio pixel</h3>
              <p class={pz.hint}>
                Para quem já tem um pixel, até em outra conta de anúncios. O WhatsApp e o Instagram
                passam a mandar os eventos para ele, com a chave de acesso que você colar.
              </p>
              <div class="grid gap-3 sm:grid-cols-2">
                <label class={pz.field}>
                  Número do pixel
                  <input
                    name="custom_dataset_id"
                    required
                    inputMode="numeric"
                    pattern="[0-9]+"
                    maxLength={40}
                    class={pz.control + ' max-w-xs'}
                    value={state.pixel.dataset_id}
                    onInput={(e) => {
                      state.pixel.dataset_id = e.currentTarget.value;
                    }}
                  />
                </label>
                <label class={pz.field}>
                  Chave de acesso
                  <input
                    name="custom_token"
                    type="password"
                    autoComplete="off"
                    maxLength={4096}
                    required={!state.customPixel}
                    placeholder={state.customPixel ? 'Já guardada. Cole outra para trocar.' : ''}
                    class={pz.control}
                    value={state.pixel.token}
                    onInput={(e) => {
                      state.pixel.token = e.currentTarget.value;
                    }}
                  />
                </label>
              </div>
              <div class="flex flex-wrap gap-2">
                <button type="submit" disabled={state.busy.has('pixel')} class={pz.primary}>
                  Usar este pixel
                </button>
                {state.customPixel && (
                  <button
                    type="button"
                    id="trackingPixelRemove"
                    disabled={state.busy.has('pixel')}
                    onClick={() => void model.removePixel()}
                    class={pz.secondary}
                  >
                    Voltar a mandar direto para a Meta
                  </button>
                )}
              </div>
            </form>
            <div class="flex flex-col gap-3">
              <h3 class={h3}>Testar com a Meta</h3>
              <p class={pz.hint}>
                Use o código que a Meta mostra na tela de testes do seu pixel. O teste aparece lá em
                alguns minutos.
              </p>
              <div>
                <button
                  type="button"
                  id="trackingMetaTestOpen"
                  onClick={() => void model.openTest()}
                  disabled={state.busy.has('testOpen')}
                  class={pz.secondary}
                >
                  Mandar um teste
                </button>
              </div>
            </div>
          </div>
        </details>
      </div>
      <dialog
        id="trackingMetaTestDialog"
        ref={dialog}
        onCancel={model.closeTest}
        aria-labelledby="trackingTestHeading"
        class="pz-tracking-dialog pz-root font-pz text-pz-ink w-full max-w-md rounded-xl border border-pz-line bg-pz-panel p-5"
      >
        <form
          id="trackingMetaTestForm"
          onSubmit={(e) => {
            e.preventDefault();
            void model.sendTest();
          }}
          class="flex flex-col gap-4"
        >
          <h2 id="trackingTestHeading" class={h2}>
            Mandar um teste
          </h2>
          <label class={pz.field}>
            Canal
            <select
              name="channel"
              value={state.channel}
              onChange={(e) =>
                void model.loadConversations(
                  e.currentTarget.value === 'instagram' ? 'instagram' : 'whatsapp',
                )
              }
              data-native=""
              class={pz.control}
            >
              <option value="whatsapp" disabled={!model.connected('whatsapp')}>
                WhatsApp
              </option>
              <option value="instagram" disabled={!model.connected('instagram')}>
                Instagram
              </option>
            </select>
          </label>
          {state.connections.filter((c) => c.channel === state.channel).length > 1 && (
            <label class={pz.field}>
              Conexão
              <select
                name="channel_account_id"
                value={state.testAccountId ?? ''}
                onChange={(e) =>
                  void model.loadConversations(
                    state.channel,
                    e.currentTarget.value ? Number(e.currentTarget.value) : null,
                  )
                }
                data-native=""
                class={pz.control}
              >
                {state.connections
                  .filter((c) => c.channel === state.channel)
                  .map((conn) => (
                    <option key={conn.channel_account_id} value={conn.channel_account_id}>
                      {conn.label}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label class={pz.field}>
            Conversa
            <select
              name="conversation_id"
              value={state.conversation}
              onChange={(e) => {
                state.conversation = e.currentTarget.value;
                render();
              }}
              data-native=""
              required
              class={pz.control}
            >
              <option value="">Escolha uma conversa</option>
              {state.conversations.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label class={pz.field}>
            Código de teste da Meta
            <input
              name="test_code"
              required
              autoComplete="off"
              maxLength={150}
              class={pz.control}
              value={state.testCode}
              onInput={(e) => {
                state.testCode = e.currentTarget.value;
              }}
            />
          </label>
          <p id="trackingTestStatus" role="status" class={pz.hint + ' empty:hidden'}>
            {state.testStatus}
          </p>
          <div class="flex gap-2">
            <button type="submit" disabled={state.busy.has('test') || loading} class={pz.primary}>
              Mandar
            </button>
            <button
              type="button"
              id="trackingMetaTestClose"
              onClick={() => void model.closeTest()}
              class={pz.secondary}
            >
              Fechar
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
