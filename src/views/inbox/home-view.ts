import { channelNames } from '../../dashboard-navigation';
import { funnelChannelFormHtml } from './funnel-channel-view';
import type { SupportedChannel } from '../../channels';
import { INBOX_SIMULATION_VIEW_HTML } from './simulation-view';

export function funnelChannelsHtml() {
  return `
<div id="funnelChannels">
  <div id="homeWorkspaceActiveContainer" class="pazo-onboarding-hub max-w-5xl mx-auto space-y-6">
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
        <div class="flex flex-wrap items-center gap-3">
          <button id="confirmWorkspaceActivation" type="button" class="pazo-primary"></button>
          <button id="cancelWorkspaceActivation" type="button" class="pazo-text-button">Voltar</button>
        </div>
      </section>
      <p id="workspaceOperationalMessage" class="pazo-field-hint" role="status"></p>
    </section>
    <div id="funnelSimulationArea" class="space-y-4" hidden>
    <section id="attendanceSetup" class="pazo-card space-y-4" aria-labelledby="attendanceSetupHeading" hidden>
      <div class="pazo-attendance-head">
        <div>
          <h3 id="attendanceSetupHeading">Configurar atendimento</h3>
          <p id="attendanceSetupSummary" class="pazo-description"></p>
        </div>
        <label class="pazo-field">Canal do atendimento
          <select id="attendanceSetupChannel">
            <option value="whatsapp">WhatsApp</option>
            <option value="instagram">Instagram</option>
          </select>
        </label>
      </div>
      <ol id="attendanceSetupSteps" class="pazo-attendance-steps" aria-label="Progresso da configuração">
        ${['Funil do canal', 'Informações do negócio', 'Pré-requisitos', 'Simulação', 'Conexão', 'Ativação']
          .map(label => `<li><span data-step-mark aria-hidden="true"></span><span>${label}</span><span data-step-status class="sr-only"></span></li>`).join('')}
      </ol>
      <div class="pazo-note pazo-attendance-next">
        <strong id="attendanceSetupNextLabel">Próxima ação</strong>
        <p id="attendanceSetupHint" class="pazo-description"></p>
        <div class="flex flex-wrap items-center gap-3">
          <button id="attendanceSetupNext" type="button" class="pazo-primary"></button>
          <button id="attendanceSetupSkip" type="button" class="pazo-text-button" hidden>Pular por agora</button>
          <button id="attendanceSetupSimulation" type="button" class="pazo-secondary" hidden>Simular atendimento</button>
        </div>
      </div>
      <div class="flex flex-wrap gap-3">
        <button type="button" id="attendanceSetupOffers" class="pazo-text-button hidden" hidden onclick="selectNavigationTab('offers', { focus: 'addBusinessOffer' })">Editar ofertas</button>
        <button type="button" class="pazo-text-button" onclick="selectNavigationTab('workspace-settings', { focus: 'trainingSchedule' })">Editar informações do negócio</button>
        <button id="attendanceSetupEditChannel" type="button" class="pazo-text-button">Editar vínculo do canal</button>
        <button id="attendanceSetupEditFunnel" type="button" class="pazo-text-button hidden" hidden>Editar funil</button>
      </div>
    </section>

    ${INBOX_SIMULATION_VIEW_HTML}

    </div>
  </div>
</div>`;
}
