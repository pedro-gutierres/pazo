import { channelNames } from '../../shared/dashboard-navigation';
import type { SupportedChannel } from '../../channels';
import { icon } from '../../shared/icons';
import { pz } from './pz-classes';

const checkLine = 'inline-flex cursor-pointer items-start gap-2.5 text-sm text-pz-ink';
// Situação do canal: o painel troca o texto e as classes `is-ready` / `is-pending`.
const status =
  'ml-auto inline-flex h-[22px] shrink-0 items-center rounded bg-pz-soft px-2 text-xs font-medium text-pz-muted empty:hidden [&.is-pending]:bg-pz-attention-soft [&.is-pending]:text-pz-attention [&.is-ready]:bg-pz-success-soft [&.is-ready]:text-pz-success';

function activationChannelFormHtml(channel: SupportedChannel) {
  const markup = `
    <p id="ruleBindingStatus" class="${pz.hint}" role="status" hidden></p>
    <form id="ruleBindingForm" class="flex flex-col gap-4 border-t border-pz-line pt-4" hidden>
        <div class="flex flex-col gap-2">
          <div class="${pz.field} max-w-md">
            <label for="channelRule">Regra do canal</label>
            <select id="channelRule" aria-describedby="ruleBindingHint"><option value="">Sem regra selecionada</option></select>
          </div>
          <p id="ruleBindingHint" class="${pz.hint}" aria-live="polite"></p>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" data-edit-linked-rule class="${pz.secondary} hidden" hidden>Editar regra</button>
          </div>
        </div>
        <div class="flex items-start gap-1.5">
          <label class="${checkLine}"><input id="allowCatalogActions" type="checkbox" class="${pz.checkbox} mt-0.5"> Permitir que a IA também venda ou agende itens do catálogo que não estão nesta regra</label>
          <button type="button" class="${pz.help} mt-0.5" data-allow-catalog-help aria-label="Ajuda sobre vendas e agendamentos fora da regra" data-pazo-help="Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.&#10;&#10;Desmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para você ou sua equipe." data-pazo-help-hover>?</button>
        </div>
        ${channel === 'whatsapp' ? `<label class="${checkLine}"><input id="whatsAppTypingIndicator" type="checkbox" class="${pz.checkbox} mt-0.5"> Marcar mensagens como lidas e mostrar que a IA está digitando</label>` : ''}
        <div class="flex justify-end">
            <button type="submit" id="saveRuleBinding" disabled class="${pz.primary}">Salvar configurações do canal</button>
        </div>
    </form>
`;
  return channel === 'whatsapp'
    ? markup
    : markup.replace(/(id|for|aria-describedby)="([^"]+)"/g, '$1="$2-instagram"');
}

export const ACTIVATION_CHANNELS_HTML = `
  <p id="onboardingStatus" class="sr-only" aria-live="polite"></p>
  <section id="automaticServiceCard" class="flex flex-col gap-4" aria-label="Ativação por canal" hidden>
    <div class="grid grid-cols-2 gap-2" role="tablist" aria-label="Canais de ativação">
      ${Object.entries(channelNames)
        .map(
          ([channel, name]) => `
        <button id="${channel}AttendanceTab" class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-pz-line bg-pz-panel px-4 py-3 text-left text-sm font-semibold text-pz-ink transition-colors hover:border-pz-control aria-selected:border-pz-primary aria-selected:ring-1 aria-selected:ring-pz-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" type="button" role="tab"
          data-attendance-tab="${channel}" data-channel-theme="${channel}" aria-controls="${channel}RuleCard"
          aria-selected="${channel === 'whatsapp'}" tabindex="${channel === 'whatsapp' ? 0 : -1}">
          ${icon(channel as SupportedChannel, `h-4 w-4 shrink-0 ${channel === 'whatsapp' ? 'text-pz-whatsapp' : 'text-pz-instagram'}`)}
          <span>${name}</span>
          <span id="${channel}AttendanceStatus" class="${status}"></span>
        </button>`,
        )
        .join('')}
    </div>
      ${Object.entries(channelNames)
        .map(
          ([channel, name]) => `
        <div id="${channel}RuleCard" class="flex flex-col gap-4" role="tabpanel" aria-labelledby="${channel}AttendanceTab" ${channel === 'whatsapp' ? '' : 'hidden'}>
          <section class="${pz.panel} flex flex-col gap-4 p-5" aria-labelledby="${channel}ChatHeading">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <h3 id="${channel}ChatHeading" class="m-0 text-base font-semibold text-pz-ink">${channel === 'whatsapp' ? 'Atendimento no WhatsApp' : 'Atendimento no Instagram Direct'}</h3>
              <button id="${channel}OperationalButton" type="button" class="${pz.primary}" disabled>Ativar IA</button>
            </div>
            <p id="${channel}OperationalMessage" class="${pz.hint}" role="status" hidden></p>
            <div class="overflow-x-auto rounded-lg border border-pz-line">
              <table class="w-full table-fixed border-collapse text-[13px] [&_td]:break-words [&_th]:break-words">
                <caption class="sr-only">Requisitos de ativação do ${name}</caption>
                <thead class="border-b border-pz-line bg-pz-soft text-[12px] text-pz-muted"><tr><th scope="col" class="px-4 py-2.5 text-left font-medium">Requisito</th><th scope="col" class="px-4 py-2.5 text-left font-medium">Situação</th></tr></thead>
                <tbody id="${channel}ReadinessActions" class="divide-y divide-pz-line"></tbody>
              </table>
            </div>
            <p id="${channel}SavedRule" class="m-0 text-sm font-semibold text-pz-ink" hidden></p>
            ${activationChannelFormHtml(channel as SupportedChannel)}
          </section>
        </div>`,
        )
        .join('')}
  </section>`;
