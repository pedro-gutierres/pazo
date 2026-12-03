import { trackingWebhookEvents } from '../../crm/tracking-contract';
import { pz } from './pz-classes';

// A lista de webhooks e o histórico são desenhados pelo Preact (src/client/tracking/tracking-lists.tsx).
const card = `${pz.panel} flex flex-col gap-4 p-5`;
const h2 = 'm-0 text-base font-semibold text-pz-ink';
const legend = 'float-left mb-3 w-full p-0 text-sm font-semibold text-pz-ink';
const group = 'm-0 flex min-w-0 flex-col gap-3 border-0 p-0';
const check = 'inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink';
const box = `class="${pz.checkbox}"`;
const smallNote = 'text-[12px] font-normal text-pz-muted';

const capiEvents = [
  ['lead_on_ad_message', 'Primeira mensagem de anúncio'],
  ['qualified_on_handoff', 'Contato passado para a equipe'],
  ['schedule_on_appointment', 'Agendamento criado'],
  ['purchase_manual', 'Venda registrada no chat'],
];

export const INBOX_TRACKING_VIEW_HTML = `
<main id="viewTracking" class="hidden flex-1 overflow-y-auto">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
    <p id="trackingStatus" role="status" class="${pz.hint} empty:hidden"></p>
    <p class="${pz.hint}">Esta tela é para quem anuncia no Facebook e no Instagram: ela avisa a Meta quando um anúncio gera contato, agendamento ou venda, para os anúncios melhorarem. Se você não anuncia, pode deixá-la como está.</p>
    <section class="${card}" aria-labelledby="trackingMetaHeading">
      <h2 id="trackingMetaHeading" class="${h2}">Conversões para anúncios da Meta (CAPI)</h2>
      <p class="${pz.hint}">Avise a Meta quando um lead chegar ou comprar para otimizar o resultado dos seus anúncios.</p>
      <form id="trackingMetaForm" class="flex flex-col gap-5">
        <fieldset class="${group}">
          <legend class="${legend}">WhatsApp</legend>
          <label class="${check}"><input type="checkbox" name="meta_capi_enabled" role="switch" class="pz-switch"> Enviar eventos do WhatsApp para a Meta</label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="${pz.field}">ID do Pixel / Dataset<input name="meta_dataset_id" inputmode="numeric" pattern="[0-9]+" maxlength="40" class="${pz.control} max-w-xs"></label>
            <label class="${pz.field}">ID da Página do Facebook (opcional)<input name="meta_page_id" inputmode="numeric" pattern="[0-9]+" maxlength="40" class="${pz.control} max-w-xs"></label>
            <label class="${pz.field}">Chave de acesso (Token)<input name="meta_access_token" type="password" autocomplete="off" maxlength="4096" class="${pz.control}"><small id="trackingTokenStatus" class="${smallNote}"></small></label>
            <label class="${pz.field}">Código de evento de teste<input name="meta_test_event_code" maxlength="150" autocomplete="off" class="${pz.control} max-w-xs"></label>
          </div>
        </fieldset>
        <fieldset class="${group}">
          <legend class="${legend}">Instagram</legend>
          <label class="${check}"><input type="checkbox" name="meta_instagram_capi_enabled" role="switch" class="pz-switch"> Enviar eventos do Instagram para a Meta</label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="${pz.field}">ID do Dataset do Instagram<input name="meta_instagram_dataset_id" inputmode="numeric" pattern="[0-9]+" maxlength="40" class="${pz.control} max-w-xs"></label>
            <label class="${pz.field}">Código de evento de teste do Instagram<input name="meta_instagram_test_event_code" maxlength="150" autocomplete="off" class="${pz.control} max-w-xs"></label>
          </div>
          <p class="${pz.hint}">Use o Dataset vinculado ao perfil profissional e autorize a permissão de eventos ao conectar o Instagram.</p>
        </fieldset>
        <fieldset class="${group}">
          <legend class="${legend}">Eventos enviados nos canais habilitados</legend>
          <div class="grid gap-2 sm:grid-cols-2">${capiEvents
            .map(
              ([value, label]) => `
            <label class="${check}"><input type="checkbox" name="${value}" ${box}> ${label}</label>`,
            )
            .join('')}
          </div>
        </fieldset>
        <p id="trackingDoubleCount" hidden class="${pz.notice}">Atenção: com os dois ativos, a Meta pode contar a mensagem e o agendamento como dois leads (LeadSubmitted) para o mesmo contato.</p>
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="${pz.primary}">Salvar configuração</button>
          <button type="button" id="trackingMetaTestOpen" class="${pz.secondary}">Testar envio na Meta</button>
        </div>
      </form>
    </section>

    <section class="${card}" aria-labelledby="trackingRulesHeading">
      <h2 id="trackingRulesHeading" class="${h2}">Regras de rastreamento por mensagem</h2>
      <p class="${pz.hint}">Quando a primeira mensagem do contato contiver uma frase ou código específico, o Pazo identifica automaticamente a origem e a campanha.</p>
      <form id="trackingRulesForm" class="flex flex-col gap-3">
        <div id="trackingRuleList" class="flex flex-col gap-3"></div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="trackingAddRule" class="${pz.secondary}">Adicionar regra</button>
          <button type="submit" class="${pz.primary}">Salvar regras</button>
        </div>
      </form>
    </section>

    <section class="${card}" aria-labelledby="trackingHooksHeading">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="trackingHooksHeading" class="${h2}">Webhooks (enviar eventos para outras ferramentas)</h2>
        <button type="button" id="trackingNewHook" class="${pz.secondary}">Adicionar webhook</button>
      </div>
      <p class="${pz.hint}">Conecte o Pazo ao n8n, Make, Zapier ou ao seu próprio sistema para receber avisos em tempo real.</p>
      <div id="trackingHookList" class="grid grid-cols-1 gap-3 md:grid-cols-2"></div>
      <form id="trackingHookForm" hidden class="flex flex-col gap-4 rounded-lg border border-pz-line p-4">
        <h3 id="trackingHookFormHeading" class="m-0 text-sm font-semibold text-pz-ink">Novo webhook</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="${pz.field}">Nome<input name="name" required maxlength="120" class="${pz.control} max-w-sm"></label>
          <label class="${pz.field}">Endereço de destino (URL HTTPS)<input name="url" type="url" required maxlength="2048" placeholder="https://" class="${pz.control}"></label>
          <label class="${pz.field}">Chave de segurança / HMAC (opcional)<input name="secret" type="password" autocomplete="off" maxlength="512" class="${pz.control}"><small id="trackingSecretStatus" class="${smallNote}"></small></label>
          <label class="${check} self-end pb-2.5"><input type="checkbox" name="active" checked ${box}> Webhook ativo</label>
        </div>
        <label id="trackingRemoveSecretLabel" class="${check}" hidden><input type="checkbox" name="remove_secret" ${box}> Remover segredo salvo</label>
        <fieldset class="${group}">
          <legend class="${legend}">Eventos assinados</legend>
          <div class="grid gap-2 sm:grid-cols-2">${trackingWebhookEvents
            .map(
              (event) => `
            <label class="${check}"><input type="checkbox" name="events" value="${event}" ${box}> ${
              {
                'lead.created': 'Novo lead (lead.created)',
                'ai.handoff': 'Transferido para a equipe (ai.handoff)',
                'appointment.created': 'Agendamento criado (appointment.created)',
                'appointment.confirmed': 'Agendamento confirmado (appointment.confirmed)',
                'conversion.recorded': 'Venda registrada (conversion.recorded)',
              }[event]
            }</label>`,
            )
            .join('')}
          </div>
        </fieldset>
        <div class="flex gap-2">
          <button type="submit" class="${pz.primary}">Salvar webhook</button>
          <button type="button" id="trackingCancelHook" class="${pz.secondary}">Cancelar</button>
        </div>
      </form>
    </section>

    <section class="${card}" aria-labelledby="trackingDeliveriesHeading">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="trackingDeliveriesHeading" class="${h2}">Histórico de disparos</h2>
        <button type="button" id="trackingReloadLogs" class="${pz.secondary}">Atualizar histórico</button>
      </div>
      <p id="trackingNoDeliveries" class="${pz.hint}">Nenhuma entrega registrada.</p>
      <div class="overflow-x-auto rounded-lg border border-pz-line" id="trackingDeliveryTable" hidden>
        <table class="w-full border-collapse text-left text-[13px] [&_th]:px-3 [&_th]:py-2.5 [&_th]:font-medium">
          <thead class="border-b border-pz-line bg-pz-soft text-[12px] text-pz-muted"><tr>
            <th scope="col" >Horário</th><th scope="col" >Integração</th><th scope="col" >Canal</th><th scope="col" >Evento</th>
            <th scope="col" >Status</th><th scope="col" >Código HTTP</th><th scope="col" >Detalhes</th>
          </tr></thead>
          <tbody id="trackingDeliveryList" class="divide-y divide-pz-line text-pz-ink"></tbody>
        </table>
      </div>
    </section>
  </div>
  <dialog id="trackingMetaTestDialog" aria-labelledby="trackingTestHeading" class="pazo-tracking-dialog pz-root font-pz text-pz-ink w-full max-w-md rounded-xl border border-pz-line bg-pz-panel p-5">
    <form id="trackingMetaTestForm" class="flex flex-col gap-4">
      <h2 id="trackingTestHeading" class="${h2}">Testar envio na Meta</h2>
      <label class="${pz.field}">Canal<select name="channel" data-native class="${pz.control}"><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option></select></label>
      <label class="${pz.field}">Conversa<select name="conversation_id" data-native required class="${pz.control}"></select></label>
      <p id="trackingTestStatus" role="status" class="${pz.hint} empty:hidden"></p>
      <div class="flex gap-2">
        <button type="submit" class="${pz.primary}">Enviar teste</button>
        <button type="button" id="trackingMetaTestClose" class="${pz.secondary}">Fechar</button>
      </div>
    </form>
  </dialog>
</main>`;
