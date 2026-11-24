import { channelNames } from '../../dashboard-navigation';
import type { SupportedChannel } from '../../channels';

function funnelChannelFormHtml(channel: SupportedChannel) {
  const markup = `
    <p id="funnelBindingStatus" class="pazo-field-hint" role="status" hidden></p>
    <form id="funnelBindingForm" class="space-y-4" hidden>
        <div class="space-y-3">
          <label class="pazo-field">Funil do canal
            <select id="channelFunnel" aria-describedby="funnelBindingHint"><option value="">Sem funil selecionado</option></select>
          </label>
          <p id="funnelBindingHint" class="pazo-field-hint" aria-live="polite"></p>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" data-edit-linked-funnel class="pazo-text-button hidden" hidden>Editar funil</button>
          </div>
        </div>
        <div class="space-y-1">
          <label class="pazo-checkbox-line"><input id="allowCatalogActions" type="checkbox" aria-describedby="catalogActionsHint"> Permitir vendas e agendamentos fora do funil</label>
          <p id="catalogActionsHint" class="pazo-field-hint">A IA pode consultar todo o catálogo quando o cliente perguntar por outro item. Com esta opção, também pode enviar links de compra e reservar horários quando o cliente pedir.</p>
        </div>
        <div class="${channel === 'instagram' ? 'pazo-save-bar ' : ''}flex justify-end">
            <button type="submit" id="saveFunnelBinding" disabled class="pazo-primary">Salvar configurações do canal</button>
        </div>
    </form>
`;
  return channel === 'whatsapp' ? markup : markup.replace(/(id|aria-describedby)="([^"]+)"/g, '$1="$2-instagram"');
}

export const FUNNEL_CHANNELS_HTML = `
  <p id="onboardingStatus" class="sr-only" aria-live="polite"></p>
  <section id="automaticServiceCard" class="space-y-4" aria-label="Atendimento por canal" hidden>
    <div class="pazo-attendance-tabs" role="tablist" aria-label="Canais de atendimento">
      ${Object.entries(channelNames).map(([channel, name]) => `
        <button id="${channel}AttendanceTab" class="pazo-attendance-tab" type="button" role="tab"
          data-attendance-tab="${channel}" aria-controls="${channel}FunnelCard"
          aria-selected="${channel === 'whatsapp'}" tabindex="${channel === 'whatsapp' ? 0 : -1}">
          <i class="fa-brands fa-${channel}" aria-hidden="true"></i>
          <span>${name}</span>
          <span id="${channel}AttendanceStatus" class="pazo-readiness-badge"></span>
        </button>`).join('')}
    </div>
      ${Object.entries(channelNames).map(([channel, name]) => `
        <div id="${channel}FunnelCard" class="pazo-attendance-panel" role="tabpanel" aria-labelledby="${channel}AttendanceTab" ${channel === 'whatsapp' ? '' : 'hidden'}>
          <section class="pazo-card space-y-4" aria-labelledby="${channel}ChatHeading">
            <div class="pazo-attendance-chat-head">
              <h3 id="${channel}ChatHeading">${channel === 'whatsapp' ? 'Conversas' : 'Direct'}</h3>
              <button id="${channel}OperationalButton" type="button" class="pazo-primary" disabled>Ativar IA</button>
            </div>
            <p id="${channel}OperationalMessage" class="pazo-field-hint" role="status" hidden></p>
            <table class="pazo-attendance-table">
              <caption class="sr-only">Requisitos de ativação do ${name}</caption>
              <thead><tr><th scope="col">Requisito</th><th scope="col">Situação</th></tr></thead>
              <tbody id="${channel}ReadinessActions"></tbody>
            </table>
          </section>
          <section class="pazo-card space-y-3" aria-labelledby="${channel}NewCustomersHeading">
            ${channel === 'whatsapp' ? `<div class="pazo-attendance-customer-head flex items-center">
              <h3 id="${channel}NewCustomersHeading">Novos clientes</h3>
              <button type="button" class="pazo-inline-help" aria-label="Ajuda sobre novos clientes" data-pazo-help="Crie e selecione um funil para orientar a IA no atendimento de quem ainda não comprou do seu negócio. O funil define como a IA conduz a conversa até o objetivo escolhido, como uma compra ou um agendamento." data-pazo-help-hover>?</button>
            </div>` : `<h3 id="${channel}NewCustomersHeading">Novos clientes</h3>
            <p class="pazo-description">O funil orienta a IA quando alguém quer contratar, comprar ou agendar um novo atendimento.</p>`}
            <p id="${channel}SavedFunnel" class="pazo-attendance-current" ${channel === 'whatsapp' ? 'hidden' : ''}></p>
            ${funnelChannelFormHtml(channel as SupportedChannel)}
          </section>
          <section class="pazo-card space-y-3" aria-labelledby="${channel}ReturningCustomersHeading">
            <h3 id="${channel}ReturningCustomersHeading">Como a IA atende clientes antigos</h3>
            <p class="pazo-description">A IA usa o pedido atual e as mensagens recentes para entender como ajudar. Em caso de dúvida, pergunta se a pessoa precisa de suporte ou quer contratar ou agendar algo novo.</p>
            <dl class="pazo-attendance-examples">
              <div><dt>“Já comprei com vocês. Como acompanho meu pedido?”</dt><dd>A IA entende que é um pedido de suporte, mesmo que seja a primeira mensagem na conversa.</dd></div>
              <div><dt>“Já fui atendido e quero contratar outro serviço.”</dt><dd>A IA usa o funil do canal, as informações do negócio e os serviços ou produtos disponíveis no funil para orientar o cliente.</dd></div>
            </dl>
            <p class="pazo-description">Para orientar sobre uma compra específica, a IA usa os detalhes compartilhados na conversa.</p>
          </section>
        </div>`).join('')}
  </section>`;
