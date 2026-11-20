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
      <label class="pazo-field">Canal do atendimento
        <select id="attendanceSetupChannel">
          <option value="whatsapp">WhatsApp</option>
          <option value="instagram">Instagram</option>
        </select>
      </label>
      <div>
        <h3 id="attendanceSetupHeading"></h3>
        <p id="attendanceSetupSummary" class="pazo-description"></p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <button id="attendanceSetupNext" type="button" class="pazo-primary"></button>
        <button id="attendanceSetupSimulation" type="button" class="pazo-secondary" hidden>Simular atendimento</button>
      </div>
      <div class="flex flex-wrap gap-3">
        <button type="button" class="pazo-text-button" onclick="selectNavigationTab('workspace-settings', { focus: 'addBusinessOffer' })">Ofertas</button>
        <button type="button" class="pazo-text-button" onclick="selectNavigationTab('workspace-settings', { focus: 'trainingSchedule' })">Informações do negócio</button>
        <button id="attendanceSetupEditChannel" type="button" class="pazo-text-button">Editar parâmetros do canal</button>
      </div>
    </section>

    ${INBOX_SIMULATION_VIEW_HTML}

    <section id="automaticServiceCard" class="pazo-card space-y-4" aria-labelledby="automaticServiceHeading">
      <div class="pazo-step-heading">
        <h3 id="automaticServiceHeading">Status do Atendimento Automático</h3>
        <span id="operationalStatus" class="pazo-readiness-badge" role="status"></span>
      </div>
      <ul class="space-y-2 text-sm">
        <li>WhatsApp <span id="readyWhatsapp" class="pazo-readiness-badge"></span><ul id="whatsappReadinessActions" hidden></ul></li>
        <li>Instagram <span id="readyInstagram" class="pazo-readiness-badge"></span><ul id="instagramReadinessActions" hidden></ul></li>
      </ul>
      <button id="workspaceOperationalButton" type="button" class="pazo-primary" disabled onclick="toggleWorkspaceOperational()">Revisar ativação</button>
      <section id="activationReview" class="pazo-note" aria-labelledby="activationReviewTitle" hidden>
        <h4 id="activationReviewTitle" tabindex="-1">Canais que começarão a responder mensagens reais</h4>
        <ul id="activationReviewChannels" class="space-y-2 mt-3 mb-3"></ul>
        <button id="confirmWorkspaceActivation" type="button" class="pazo-primary" onclick="toggleWorkspaceOperational(true)">Ativar atendimento</button>
        <button type="button" class="pazo-text-button" onclick="cancelWorkspaceActivation()">Voltar</button>
      </section>
      <p id="workspaceActiveChannelNotice" class="pazo-field-hint" hidden>Enquanto o atendimento do negócio estiver ativo, outros canais começarão a responder ao concluir as pendências da configuração.</p>
      <p id="workspaceOperationalMessage" class="pazo-field-hint" role="status"></p>
    </section>
  </div>
</main>`;
}
