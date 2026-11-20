export function inboxHomeViewHtml(isHidden: boolean) {
  return `
<main id="viewOnboarding" class="${isHidden ? 'hidden ' : ''}flex-1 overflow-y-auto">
  <div id="homeWorkspaceActiveContainer" class="pazo-onboarding-hub max-w-5xl mx-auto space-y-6">
    <section class="pazo-card pazo-welcome">
      <div>
        <p id="businessProfileLabel" class="pazo-eyebrow"></p>
        <h2 id="homeWorkspaceName">Meu negócio</h2>
        <p id="onboardingStatus" class="pazo-description" aria-live="polite"></p>
      </div>
      <div class="pazo-welcome-actions">
        <button type="button" onclick="selectNavigationTab('support-simular')" class="pazo-primary">
          Simular atendimento →
        </button>
        <button type="button" onclick="selectNavigationTab('chat')" class="pazo-secondary">
          Abrir conversas do WhatsApp →
        </button>
      </div>
    </section>

    <div class="pazo-section-head">
      <h3>Módulos e Recursos</h3>
      <span class="pazo-field-hint">Acesse e gerencie as configurações do seu negócio.</span>
    </div>

    <section class="pazo-setup-grid" aria-label="Módulos operacionais do negócio">
      <div class="pazo-card pazo-step-card">
        <div class="pazo-step-heading">
          <h3>WhatsApp Oficial</h3>
        </div>
        <p class="pazo-description">Conecte e diagnostique o número usado no atendimento pela API oficial da Meta.</p>
        <div class="pazo-step-actions">
          <button type="button" onclick="selectNavigationTab('settings')" class="pazo-secondary">Configurar WhatsApp</button>
        </div>
      </div>

    </section>

    <section id="automaticServiceCard" class="pazo-card space-y-4" aria-labelledby="automaticServiceHeading">
      <div class="pazo-step-heading">
        <h3 id="automaticServiceHeading">Status do Atendimento Automático</h3>
        <span id="operationalStatus" class="pazo-readiness-badge" role="status"></span>
      </div>
      <ul class="space-y-2 text-sm">
        <li id="conversionReadinessItem" class="hidden">Link de conversão <span id="readyConversion" class="pazo-readiness-badge"></span></li>
        <li>Dados do negócio <span id="readyTraining" class="pazo-readiness-badge"></span></li>
        <li>WhatsApp <span id="readyWhatsapp" class="pazo-readiness-badge"></span></li>
        <li>Instagram <span id="readyInstagram" class="pazo-readiness-badge"></span></li>
        <li id="agendaReadinessItem">Agenda e profissionais <span id="readyAgenda" class="pazo-readiness-badge"></span></li>
      </ul>
      <details id="agendaModeDetails">
        <summary>Preparar Agenda</summary>
        <label class="pazo-field">Forma de uso da Agenda
          <select id="scheduleMode" onchange="updateScheduleExplanation()">
            <option value="pazo">Minha agenda principal ficará no Pazo</option>
            <option value="dedicated">Vou reservar períodos exclusivos para o Pazo</option>
            <option value="external_manual">Vou atualizar as ocupações de outra agenda</option>
          </select>
        </label>
        <p id="scheduleExplanation" class="pazo-field-hint"></p>
        <label id="maintenanceAcknowledgedLabel" class="hidden"><input type="checkbox" id="maintenanceAcknowledged"> Confirmo que vou manter os horários atualizados no Pazo.</label>
        <button id="saveAgendaReadinessBtn" type="button" class="pazo-secondary" onclick="onboardingAction('agenda',{mode:document.getElementById('scheduleMode').value,maintenanceAcknowledged:document.getElementById('maintenanceAcknowledged').checked})">Salvar preparação da Agenda</button>
      </details>
      <button id="workspaceOperationalButton" type="button" class="pazo-primary" disabled onclick="toggleWorkspaceOperational()">Ativar IA</button>
      <p id="workspaceOperationalMessage" class="pazo-field-hint" role="status"></p>
    </section>
  </div>
</main>`;
}
