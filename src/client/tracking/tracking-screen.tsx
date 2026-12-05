import { useLayoutEffect, useRef } from 'preact/hooks';
import { trackingWebhookEvents } from '../../crm/tracking-contract';
import { pz } from '../../views/inbox/pz-classes';
import { Button, PartialListNote } from '../components';
import { TrackingHooks, DeliveryRows } from './tracking-lists';
import type { TrackingModel } from './tracking-model';
const card = pz.panel + ' flex flex-col gap-4 p-5';
const h2 = 'm-0 text-base font-semibold text-pz-ink';
const legend = 'float-left mb-3 w-full p-0 text-sm font-semibold text-pz-ink';
const group = 'm-0 flex min-w-0 flex-col gap-3 border-0 p-0';
const check = 'inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink';
const smallNote = 'text-[12px] font-normal text-pz-muted';

const metaFields = {
  whatsapp: [
    ['meta_dataset_id', 'ID do Pixel / Dataset', 'id'],
    ['meta_page_id', 'ID da Página do Facebook (opcional)', 'id'],
    ['meta_access_token', 'Chave de acesso (Token)', 'secret'],
    ['meta_test_event_code', 'Código de evento de teste', 'code'],
  ],
  instagram: [
    ['meta_instagram_dataset_id', 'ID do Dataset do Instagram', 'id'],
    ['meta_instagram_test_event_code', 'Código de evento de teste do Instagram', 'code'],
  ],
} as const;

const capiEvents = [
  ['lead_on_ad_message', 'Primeira mensagem de anúncio'],
  ['qualified_on_handoff', 'Contato passado para a equipe'],
  ['schedule_on_appointment', 'Agendamento criado'],
  ['purchase_manual', 'Venda registrada no chat'],
] as const;
const ruleFields = [
  ['matchText', 'Frase ou código', 200],
  ['sourceLabel', 'Origem', 100],
  ['campaignLabel', 'Campanha', 100],
] as const;
const eventLabels = {
  'lead.created': 'Novo lead (lead.created)',
  'ai.handoff': 'Transferido para a equipe (ai.handoff)',
  'appointment.created': 'Agendamento criado (appointment.created)',
  'appointment.confirmed': 'Agendamento confirmado (appointment.confirmed)',
  'conversion.recorded': 'Venda registrada (conversion.recorded)',
};

export function TrackingScreen({ model }: { model: TrackingModel }) {
  const { state, render } = model;
  const { meta, editor } = state;
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (state.testOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!state.testOpen && dialog.current?.open) dialog.current.close();
  }, [state.testOpen]);
  useLayoutEffect(() => {
    if (editor) nameInput.current?.focus();
  }, [editor]);
  return (
    <>
      <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
        <p id="trackingStatus" role="status" class={pz.hint + ' empty:hidden'}>
          {state.status}
        </p>
        <p class={pz.hint}>
          Esta tela é para quem anuncia no Facebook e no Instagram: ela avisa a Meta quando um
          anúncio gera contato, agendamento ou venda, para os anúncios melhorarem. Se você não
          anuncia, pode deixá-la como está.
        </p>
        <section class={card} aria-labelledby="trackingMetaHeading">
          <h2 id="trackingMetaHeading" class={h2}>
            Conversões para anúncios da Meta (CAPI)
          </h2>
          <p class={pz.hint}>
            Avise a Meta quando um lead chegar ou comprar para otimizar o resultado dos seus
            anúncios.
          </p>
          <form
            id="trackingMetaForm"
            onSubmit={(e) => {
              e.preventDefault();
              void model.saveMeta();
            }}
            class="flex flex-col gap-5"
          >
            {(['whatsapp', 'instagram'] as const).map((channel) => {
              const instagram = channel === 'instagram';
              const name = instagram ? 'Instagram' : 'WhatsApp';
              const flag = instagram ? 'meta_instagram_capi_enabled' : 'meta_capi_enabled';
              return (
                <fieldset key={channel} class={group}>
                  <legend class={legend}>{name}</legend>
                  <label class={check}>
                    <input
                      type="checkbox"
                      name={flag}
                      role="switch"
                      class="pz-switch"
                      checked={meta[flag]}
                      aria-checked={meta[flag]}
                      onChange={(e) => {
                        meta[flag] = e.currentTarget.checked;
                        render();
                      }}
                    />{' '}
                    Enviar eventos do {name} para a Meta
                  </label>
                  <div class="grid gap-3 sm:grid-cols-2">
                    {metaFields[channel].map((field) => {
                      const [name, label, kind] = field;
                      return (
                        <label key={name} class={pz.field}>
                          {label}
                          <input
                            name={name}
                            // O Preact tipa cada `type` à parte; a união dos dois é válida no HTML.
                            type={(kind === 'secret' ? 'password' : 'text') as 'text'}
                            maxLength={kind === 'id' ? 40 : kind === 'secret' ? 4096 : 150}
                            inputMode={kind === 'id' ? 'numeric' : undefined}
                            pattern={kind === 'id' ? '[0-9]+' : undefined}
                            autoComplete={kind === 'id' ? undefined : 'off'}
                            class={kind === 'secret' ? pz.control : pz.control + ' max-w-xs'}
                            value={meta[name]}
                            onInput={(e) => {
                              meta[name] = e.currentTarget.value;
                            }}
                          />
                          {kind === 'secret' && (
                            <small id="trackingTokenStatus" class={smallNote}>
                              {state.hasToken && 'Token salvo'}
                            </small>
                          )}
                        </label>
                      );
                    })}
                  </div>
                  {instagram && (
                    <p class={pz.hint}>
                      Use o Dataset vinculado ao perfil profissional e autorize a permissão de
                      eventos ao conectar o Instagram.
                    </p>
                  )}
                </fieldset>
              );
            })}
            <fieldset class={group}>
              <legend class={legend}>Eventos enviados nos canais habilitados</legend>
              <div class="grid gap-2 sm:grid-cols-2">
                {capiEvents.map(([value, label]) => (
                  <label key={value} class={check}>
                    <input
                      type="checkbox"
                      name={value}
                      class={pz.checkbox}
                      checked={meta.capi_events[value]}
                      onChange={(e) => {
                        meta.capi_events[value] = e.currentTarget.checked;
                        render();
                      }}
                    />{' '}
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <p
              id="trackingDoubleCount"
              hidden={
                !(meta.capi_events.lead_on_ad_message && meta.capi_events.schedule_on_appointment)
              }
              class={pz.notice}
            >
              Atenção: com os dois ativos, a Meta pode contar a mensagem e o agendamento como dois
              leads (LeadSubmitted) para o mesmo contato.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={state.busy.has('meta') || state.busy.has('load')}
                class={pz.primary}
              >
                Salvar configuração
              </button>
              <button
                type="button"
                id="trackingMetaTestOpen"
                onClick={() => void model.openTest()}
                disabled={state.busy.has('testOpen')}
                class={pz.secondary}
              >
                Testar envio na Meta
              </button>
            </div>
          </form>
        </section>

        <section class={card} aria-labelledby="trackingRulesHeading">
          <h2 id="trackingRulesHeading" class={h2}>
            Regras de rastreamento por mensagem
          </h2>
          <p class={pz.hint}>
            Quando a primeira mensagem do contato contiver uma frase ou código específico, o Pazo
            identifica automaticamente a origem e a campanha.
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
                    Remover regra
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
                Adicionar regra
              </button>
              <button
                type="submit"
                disabled={state.busy.has('rules') || state.busy.has('load')}
                class={pz.primary}
              >
                Salvar regras
              </button>
            </div>
          </form>
        </section>

        <section class={card} aria-labelledby="trackingHooksHeading">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="trackingHooksHeading" class={h2}>
              Webhooks (enviar eventos para outras ferramentas)
            </h2>
            <button
              type="button"
              id="trackingNewHook"
              onClick={() => void model.editHook()}
              disabled={state.hooks.length >= 5}
              class={pz.secondary}
            >
              Adicionar webhook
            </button>
          </div>
          <p class={pz.hint}>
            Conecte o Pazo ao n8n, Make, Zapier ou ao seu próprio sistema para receber avisos em
            tempo real.
          </p>
          <div id="trackingHookList" class="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TrackingHooks hooks={state.hooks} busy={state.busy} onAction={model.hookAction} />
          </div>
          <form
            id="trackingHookForm"
            onSubmit={(e) => {
              e.preventDefault();
              void model.saveHook();
            }}
            hidden={!editor}
            class="flex flex-col gap-4 rounded-lg border border-pz-line p-4"
          >
            {editor && (
              <>
                <h3 id="trackingHookFormHeading" class="m-0 text-sm font-semibold text-pz-ink">
                  {editor.id ? 'Editar webhook' : 'Novo webhook'}
                </h3>
                <div class="grid gap-3 sm:grid-cols-2">
                  <label class={pz.field}>
                    Nome
                    <input
                      name="name"
                      ref={nameInput}
                      value={editor.name}
                      onInput={(e) => {
                        editor.name = e.currentTarget.value;
                      }}
                      required
                      maxLength={120}
                      class={pz.control + ' max-w-sm'}
                    />
                  </label>
                  <label class={pz.field}>
                    Endereço de destino (URL HTTPS)
                    <input
                      name="url"
                      value={editor.url}
                      onInput={(e) => {
                        editor.url = e.currentTarget.value;
                      }}
                      type="url"
                      required
                      maxLength={2048}
                      placeholder="https://"
                      class={pz.control}
                    />
                  </label>
                  <label class={pz.field}>
                    Chave de segurança / HMAC (opcional)
                    <input
                      name="secret"
                      value={editor.secret}
                      onInput={(e) => {
                        editor.secret = e.currentTarget.value;
                      }}
                      type="password"
                      autoComplete="off"
                      maxLength={512}
                      class={pz.control}
                    />
                    <small id="trackingSecretStatus" class={smallNote}>
                      {editor.has_secret && 'Segredo salvo'}
                    </small>
                  </label>
                  <label class={check + ' self-end pb-2.5'}>
                    <input
                      type="checkbox"
                      name="active"
                      checked={editor.active}
                      onChange={(e) => {
                        editor.active = e.currentTarget.checked;
                        render();
                      }}
                      class={pz.checkbox}
                    />{' '}
                    Webhook ativo
                  </label>
                </div>
                <label id="trackingRemoveSecretLabel" class={check} hidden={!editor.has_secret}>
                  <input
                    type="checkbox"
                    name="remove_secret"
                    checked={editor.remove_secret}
                    onChange={(e) => {
                      editor.remove_secret = e.currentTarget.checked;
                      render();
                    }}
                    class={pz.checkbox}
                  />{' '}
                  Remover segredo salvo
                </label>
                <fieldset class={group}>
                  <legend class={legend}>Eventos assinados</legend>
                  <div class="grid gap-2 sm:grid-cols-2">
                    {trackingWebhookEvents.map((event) => (
                      <label key={event} class={check}>
                        <input
                          type="checkbox"
                          name="events"
                          value={event}
                          class={pz.checkbox}
                          checked={editor?.events.includes(event) ?? false}
                          onChange={(e) => {
                            if (!editor) return;
                            editor.events = e.currentTarget.checked
                              ? [...editor.events, event]
                              : editor.events.filter((v) => v !== event);
                            render();
                          }}
                        />{' '}
                        {eventLabels[event]}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div class="flex gap-2">
                  <button
                    type="submit"
                    disabled={state.busy.has('hook') || state.busy.has('load')}
                    class={pz.primary}
                  >
                    Salvar webhook
                  </button>
                  <button
                    type="button"
                    id="trackingCancelHook"
                    onClick={() => void model.closeHook()}
                    class={pz.secondary}
                  >
                    Cancelar
                  </button>
                </div>
              </>
            )}
          </form>
        </section>

        <section class={card} aria-labelledby="trackingDeliveriesHeading">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="trackingDeliveriesHeading" class={h2}>
              Histórico de disparos
            </h2>
            <button
              type="button"
              id="trackingReloadLogs"
              onClick={() => void model.reloadLogs()}
              disabled={state.busy.has('logs')}
              class={pz.secondary}
            >
              Atualizar histórico
            </button>
          </div>
          <PartialListNote
            shown={state.logs.length}
            total={state.logsTotal}
            rest="As mais antigas não aparecem aqui."
          />
          <p id="trackingNoDeliveries" hidden={Boolean(state.logs.length)} class={pz.hint}>
            Nenhuma entrega registrada.
          </p>
          <div
            class="overflow-x-auto rounded-lg border border-pz-line"
            id="trackingDeliveryTable"
            hidden={!state.logs.length}
          >
            <table class="w-full border-collapse text-left text-[13px] [&_th]:px-3 [&_th]:py-2.5 [&_th]:font-medium">
              <thead class="border-b border-pz-line bg-pz-soft text-[12px] text-pz-muted">
                <tr>
                  <th scope="col">Horário</th>
                  <th scope="col">Integração</th>
                  <th scope="col">Canal</th>
                  <th scope="col">Evento</th>
                  <th scope="col">Status</th>
                  <th scope="col">Código HTTP</th>
                  <th scope="col">Detalhes</th>
                </tr>
              </thead>
              <tbody id="trackingDeliveryList" class="divide-y divide-pz-line text-pz-ink">
                <DeliveryRows rows={state.logs} />
              </tbody>
            </table>
          </div>
        </section>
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
            Testar envio na Meta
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
              <option value="whatsapp" disabled={!state.ready.whatsapp}>
                WhatsApp
              </option>
              <option value="instagram" disabled={!state.ready.instagram}>
                Instagram
              </option>
            </select>
          </label>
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
              <option value="">Selecione uma conversa</option>
              {state.conversations.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <p id="trackingTestStatus" role="status" class={pz.hint + ' empty:hidden'}>
            {state.testStatus}
          </p>
          <div class="flex gap-2">
            <button
              type="submit"
              disabled={state.busy.has('test') || state.busy.has('load')}
              class={pz.primary}
            >
              Enviar teste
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
