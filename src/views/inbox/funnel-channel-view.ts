import { channelNames } from '../../dashboard-navigation';
import type { SupportedChannel } from '../../channels';

function funnelChannelFormHtml(channel: SupportedChannel) {
  const markup = `
    <p id="funnelBindingStatus" class="pazo-field-hint" role="status" hidden></p>
    <form id="funnelBindingForm" class="space-y-4" hidden>
        <div class="space-y-3">
          <label class="pazo-field">Funil deste canal
            <select id="channelFunnel" aria-describedby="funnelBindingHint"><option value="">Sem funil selecionado</option></select>
          </label>
          <p id="funnelBindingHint" class="pazo-field-hint" aria-live="polite"></p>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" data-edit-linked-funnel class="pazo-text-button hidden" hidden>Editar funil</button>
          </div>
        </div>
        <div class="pazo-save-bar flex justify-end">
          <button type="submit" id="saveFunnelBinding" disabled class="pazo-primary">Salvar vínculo</button>
        </div>
    </form>
`;
  return channel === 'whatsapp' ? markup : markup.replace(/(id|aria-describedby)="([^"]+)"/g, '$1="$2-instagram"');
}

export const FUNNEL_CHANNELS_HTML = `
  <p id="onboardingStatus" class="sr-only" aria-live="polite"></p>
  <section id="automaticServiceCard" class="pazo-card space-y-4" aria-labelledby="automaticServiceHeading" hidden>
    <h3 id="automaticServiceHeading">Canais</h3>
    <ul class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      ${Object.entries(channelNames).map(([channel, name]) => `
        <li class="pazo-card space-y-3 min-w-0" id="${channel}FunnelCard">
          <div class="pazo-attendance-channel-head">
            <strong>${name}</strong>
            <span id="${channel}AttendanceStatus" class="pazo-readiness-badge"></span>
          </div>
          <p id="${channel}AttendanceAccount" class="pazo-field-hint"></p>
          <ul id="${channel}ReadinessActions" class="pazo-attendance-pending" hidden></ul>
          <p id="${channel}SavedFunnel" class="pazo-field-hint"></p>
          ${funnelChannelFormHtml(channel as SupportedChannel)}
          <button id="${channel}OperationalButton" type="button" class="pazo-secondary" disabled></button>
        </li>`).join('')}
    </ul>
    <section id="activationReview" class="pazo-note pazo-attendance-next" aria-labelledby="activationReviewTitle" hidden>
      <h4 id="activationReviewTitle" tabindex="-1">Revisar ativação</h4>
      <p id="activationReviewAccount" class="text-sm font-semibold"></p>
      <p id="activationReviewObjective" class="text-sm"></p>
      <p id="activationReviewSummary" class="pazo-description"></p>
      <div class="flex flex-wrap gap-3">
        <button id="confirmWorkspaceActivation" type="button" class="pazo-primary"></button>
        <button id="cancelWorkspaceActivation" type="button" class="pazo-text-button">Voltar</button>
      </div>
    </section>
    <p id="workspaceOperationalMessage" class="pazo-field-hint" role="status"></p>
  </section>`;
