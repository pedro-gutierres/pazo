import { channelNames } from '../../dashboard-navigation';
import { INBOX_SIMULATION_VIEW_HTML } from './simulation-view';

export function inboxHomeViewHtml(isHidden: boolean) {
  return `
<main id="viewOnboarding" class="${isHidden ? 'hidden ' : ''}flex-1 overflow-y-auto">
  <div id="homeWorkspaceActiveContainer" class="pazo-onboarding-hub max-w-5xl mx-auto space-y-6">
    <section class="pazo-card pazo-welcome">
      <p id="businessProfileLabel" class="pazo-eyebrow"></p>
      <h2 id="homeWorkspaceName">Meu negócio</h2>
      <p id="onboardingStatus" class="pazo-description" aria-live="polite"></p>
    </section>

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
        ${['Oferta', 'Informações do negócio', 'Objetivo do canal', 'Simulação', 'Conexão', 'Ativação']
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
        <button type="button" class="pazo-text-button" onclick="selectNavigationTab('workspace-settings', { focus: 'addBusinessOffer' })">Editar ofertas</button>
        <button type="button" class="pazo-text-button" onclick="selectNavigationTab('workspace-settings', { focus: 'trainingSchedule' })">Editar informações do negócio</button>
        <button id="attendanceSetupEditChannel" type="button" class="pazo-text-button">Editar parâmetros do canal</button>
        <button id="attendanceSetupQualification" type="button" class="pazo-text-button" onclick="selectNavigationTab('attendance-base', { focus: 'attendanceQualificationQuestions' })" hidden>Editar perguntas de qualificação</button>
      </div>
    </section>

    ${INBOX_SIMULATION_VIEW_HTML}

    <section id="automaticServiceCard" class="pazo-card space-y-4" aria-labelledby="automaticServiceHeading" hidden>
      <h3 id="automaticServiceHeading">Status do Atendimento Automático</h3>
      <ul class="pazo-attendance-channels">
        ${Object.entries(channelNames).map(([channel, name]) => `
          <li>
            <div class="pazo-attendance-channel-head">
              <strong>${name}</strong>
              <span id="${channel}AttendanceStatus" class="pazo-readiness-badge"></span>
            </div>
            <p id="${channel}AttendanceAccount" class="pazo-field-hint"></p>
            <ul id="${channel}ReadinessActions" class="pazo-attendance-pending" hidden></ul>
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
  </div>
</main>`;
}
