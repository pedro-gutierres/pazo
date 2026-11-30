import { trackingWebhookEvents } from '../../crm/tracking-contract';

const capiEvents = [
  ['lead_on_ad_message', 'Primeira mensagem de anúncio'],
  ['qualified_on_handoff', 'Transbordo pela IA'],
  ['schedule_on_appointment', 'Agendamento criado'],
  ['purchase_manual', 'Venda registrada no chat'],
];

export const INBOX_TRACKING_VIEW_HTML = `
<main id="viewTracking" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="mx-auto max-w-5xl space-y-5 text-sm">
    <p id="trackingStatus" role="status" class="pazo-field-hint"></p>
    <p class="pazo-field-hint">O Funil conta conversas do WhatsApp e do Instagram. O histórico abaixo mostra os disparos das integrações habilitadas.</p>
    <section class="pazo-card space-y-4" aria-labelledby="trackingMetaHeading">
      <h2 id="trackingMetaHeading" class="text-base font-bold">Conversões para anúncios da Meta (CAPI)</h2>
      <p class="pazo-field-hint">Avise a Meta quando um lead chegar ou comprar para otimizar o resultado dos seus anúncios.</p>
      <form id="trackingMetaForm" class="space-y-4">
        <fieldset class="space-y-3">
          <legend class="font-semibold">WhatsApp</legend>
          <label class="flex items-center gap-2"><input type="checkbox" name="meta_capi_enabled" role="switch"> Enviar eventos do WhatsApp para a Meta</label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="pazo-field">ID do Pixel / Dataset<input name="meta_dataset_id" inputmode="numeric" pattern="[0-9]+" maxlength="40" class="w-full max-w-xs"></label>
            <label class="pazo-field">ID da Página do Facebook (opcional)<input name="meta_page_id" inputmode="numeric" pattern="[0-9]+" maxlength="40" class="w-full max-w-xs"></label>
            <label class="pazo-field">Chave de acesso (Token)<input name="meta_access_token" type="password" autocomplete="off" maxlength="4096"><small id="trackingTokenStatus"></small></label>
            <label class="pazo-field">Código de evento de teste<input name="meta_test_event_code" maxlength="150" autocomplete="off" class="w-full max-w-xs"></label>
          </div>
        </fieldset>
        <fieldset class="space-y-3">
          <legend class="font-semibold">Instagram</legend>
          <label class="flex items-center gap-2"><input type="checkbox" name="meta_instagram_capi_enabled" role="switch"> Enviar eventos do Instagram para a Meta</label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="pazo-field">ID do Dataset do Instagram<input name="meta_instagram_dataset_id" inputmode="numeric" pattern="[0-9]+" maxlength="40" class="w-full max-w-xs"></label>
            <label class="pazo-field">Código de evento de teste do Instagram<input name="meta_instagram_test_event_code" maxlength="150" autocomplete="off" class="w-full max-w-xs"></label>
          </div>
          <p class="pazo-field-hint">Use o Dataset vinculado ao perfil profissional e autorize a permissão de eventos ao conectar o Instagram.</p>
        </fieldset>
        <fieldset class="space-y-2">
          <legend class="font-semibold">Eventos enviados nos canais habilitados</legend>
          <div class="grid gap-2 sm:grid-cols-2">${capiEvents
            .map(
              ([value, label]) => `
            <label class="flex items-center gap-2"><input type="checkbox" name="${value}"> ${label}</label>`,
            )
            .join('')}
          </div>
        </fieldset>
        <p id="trackingDoubleCount" hidden class="rounded-lg border border-pazo-warning-line bg-pazo-warning-soft text-pazo-warning p-3 text-xs">Atenção: com os dois ativos, a Meta pode contar a mensagem e o agendamento como dois leads (LeadSubmitted) para o mesmo contato.</p>
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="pazo-primary">Salvar configuração</button>
          <button type="button" id="trackingMetaTestOpen" class="pazo-secondary">Testar envio na Meta</button>
        </div>
      </form>
    </section>

    <section class="pazo-card space-y-4" aria-labelledby="trackingRulesHeading">
      <h2 id="trackingRulesHeading" class="text-base font-bold">Regras de rastreamento por mensagem</h2>
      <p class="pazo-field-hint">Quando a primeira mensagem do contato contiver uma frase ou código específico, o Pazo identifica automaticamente a origem e a campanha.</p>
      <form id="trackingRulesForm" class="space-y-3">
        <div id="trackingRuleList" class="space-y-3"></div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="trackingAddRule" class="pazo-secondary">Adicionar regra</button>
          <button type="submit" class="pazo-primary">Salvar regras</button>
        </div>
      </form>
    </section>

    <section class="pazo-card space-y-4" aria-labelledby="trackingHooksHeading">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="trackingHooksHeading" class="text-base font-bold">Webhooks (enviar eventos para outras ferramentas)</h2>
        <button type="button" id="trackingNewHook" class="pazo-secondary">Adicionar webhook</button>
      </div>
      <p class="pazo-field-hint">Conecte o Pazo ao n8n, Make, Zapier ou ao seu próprio sistema para receber avisos em tempo real.</p>
      <div id="trackingHookList" class="space-y-3"></div>
      <form id="trackingHookForm" hidden class="space-y-3">
        <h3 id="trackingHookFormHeading" class="font-semibold">Novo webhook</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="pazo-field">Nome<input name="name" required maxlength="120" class="w-full max-w-sm"></label>
          <label class="pazo-field">Endereço de destino (URL HTTPS)<input name="url" type="url" required maxlength="2048" placeholder="https://"></label>
          <label class="pazo-field">Chave de segurança / HMAC (opcional)<input name="secret" type="password" autocomplete="off" maxlength="512"><small id="trackingSecretStatus"></small></label>
          <label class="flex items-center gap-2"><input type="checkbox" name="active" checked> Webhook ativo</label>
        </div>
        <label id="trackingRemoveSecretLabel" hidden><input type="checkbox" name="remove_secret"> Remover segredo salvo</label>
        <fieldset class="space-y-2">
          <legend class="font-semibold">Eventos assinados</legend>
          <div class="grid gap-2 sm:grid-cols-2">${trackingWebhookEvents
            .map(
              (event) => `
            <label class="flex items-center gap-2"><input type="checkbox" name="events" value="${event}"> ${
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
          <button type="submit" class="pazo-primary">Salvar webhook</button>
          <button type="button" id="trackingCancelHook" class="pazo-secondary">Cancelar</button>
        </div>
      </form>
    </section>

    <section class="pazo-card space-y-4" aria-labelledby="trackingDeliveriesHeading">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="trackingDeliveriesHeading" class="text-base font-bold">Histórico de disparos</h2>
        <button type="button" id="trackingReloadLogs" class="pazo-secondary">Atualizar histórico</button>
      </div>
      <p id="trackingNoDeliveries" class="pazo-field-hint">Nenhuma entrega registrada.</p>
      <div class="overflow-x-auto" id="trackingDeliveryTable" hidden>
        <table class="w-full text-left text-xs">
          <thead><tr>
            <th scope="col" class="p-2">Horário</th><th scope="col" class="p-2">Integração</th><th scope="col" class="p-2">Canal</th><th scope="col" class="p-2">Evento</th>
            <th scope="col" class="p-2">Status</th><th scope="col" class="p-2">Código HTTP</th><th scope="col" class="p-2">Detalhes</th>
          </tr></thead>
          <tbody id="trackingDeliveryList"></tbody>
        </table>
      </div>
    </section>
  </div>
  <dialog id="trackingMetaTestDialog" aria-labelledby="trackingTestHeading" class="pazo-tracking-dialog pazo-card">
    <form id="trackingMetaTestForm" class="space-y-3">
      <h2 id="trackingTestHeading" class="text-base font-bold">Testar envio na Meta</h2>
      <label class="pazo-field">Canal<select name="channel" data-native><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option></select></label>
      <label class="pazo-field">Conversa<select name="conversation_id" data-native required></select></label>
      <p id="trackingTestStatus" role="status" class="pazo-field-hint"></p>
      <div class="flex gap-2">
        <button type="submit" class="pazo-primary">Enviar teste</button>
        <button type="button" id="trackingMetaTestClose" class="pazo-secondary">Fechar</button>
      </div>
    </form>
  </dialog>
</main>`;
