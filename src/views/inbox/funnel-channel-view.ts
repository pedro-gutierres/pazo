import { channelNames } from '../../shared/dashboard-navigation';
import type { SupportedChannel } from '../../channels/channels';

function funnelChannelFormHtml(channel: SupportedChannel) {
  const markup = `
    <p id="funnelBindingStatus" class="pazo-field-hint" role="status" hidden></p>
    <form id="funnelBindingForm" class="space-y-4" hidden>
        <div class="space-y-3">
          <div class="pazo-field">
            <div class="flex items-center">
              <label for="channelFunnel">Funil do canal</label>
              <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre o funil do canal" data-pazo-help="Selecione qual funil este canal vai usar no atendimento aos clientes." data-pazo-help-hover>?</button>
            </div>
            <select id="channelFunnel" aria-describedby="funnelBindingHint"><option value="">Sem funil selecionado</option></select>
          </div>
          <p id="funnelBindingHint" class="pazo-field-hint" aria-live="polite"></p>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" data-edit-linked-funnel class="pazo-text-button hidden" hidden>Editar funil</button>
          </div>
        </div>
        <div class="flex items-start">
          <label class="pazo-checkbox-line"><input id="allowCatalogActions" type="checkbox"> Permitir vendas e agendamentos de serviços e produtos que não estão cadastrados dentro do funil</label>
          <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre vendas e agendamentos fora do funil" data-pazo-help="Marcado: a IA continua priorizando as ofertas do funil selecionado, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.&#10;&#10;Desmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora do funil — se o cliente insistir, ela orienta ou encaminha para a sua equipe." data-pazo-help-hover>?</button>
        </div>
        <div class="flex justify-end">
            <button type="submit" id="saveFunnelBinding" disabled class="pazo-primary">Salvar configurações do canal</button>
        </div>
    </form>
`;
  return channel === 'whatsapp' ? markup : markup.replace(/(id|for|aria-describedby)="([^"]+)"/g, '$1="$2-instagram"');
}

export const FUNNEL_CHANNELS_HTML = `
  <p id="onboardingStatus" class="sr-only" aria-live="polite"></p>
  <section id="automaticServiceCard" class="space-y-4" aria-label="Atendimento por canal" hidden>
    <div class="pazo-attendance-tabs" role="tablist" aria-label="Canais de atendimento">
      ${Object.entries(channelNames).map(([channel, name]) => `
        <button id="${channel}AttendanceTab" class="pazo-attendance-tab" type="button" role="tab"
          data-attendance-tab="${channel}" data-channel-theme="${channel}" aria-controls="${channel}FunnelCard"
          aria-selected="${channel === 'whatsapp'}" tabindex="${channel === 'whatsapp' ? 0 : -1}">
          <i class="fa-brands fa-${channel} pazo-attendance-tab-icon" aria-hidden="true"></i>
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
            <p id="${channel}SavedFunnel" class="pazo-attendance-current" hidden></p>
            ${funnelChannelFormHtml(channel as SupportedChannel)}
          </section>
        </div>`).join('')}
  </section>`;
