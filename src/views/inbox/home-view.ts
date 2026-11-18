export function inboxHomeViewHtml(isHidden: boolean = true, hasWorkspace: boolean = true) {
  return `
<main id="viewOnboarding" class="${isHidden ? 'hidden ' : ''}flex-1 overflow-y-auto">
  <!-- ESTADO SEM NEGÓCIO SELECIONADO (HOME INICIAL) -->
  <div id="homeNoWorkspaceState" class="${hasWorkspace ? 'hidden ' : ''}max-w-2xl mx-auto py-16 px-4 text-center">
    <div class="w-16 h-16 rounded-2xl bg-neutral-100 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-2xl text-neutral-400 dark:text-neutral-300 mb-6 mx-auto shadow-sm">
      <i class="fa-solid fa-cubes-stacked"></i>
    </div>
    <h2 class="text-2xl font-extrabold text-neutral-900 dark:text-white tracking-tight">Selecione ou crie um negócio para começar</h2>
    <p class="text-neutral-500 dark:text-neutral-400 text-sm mt-3 max-w-md mx-auto leading-relaxed">
      Cada negócio é vinculado a um sistema de automação independente com sua própria IA, conversas, agenda e conexão de WhatsApp.
    </p>

    <div class="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
      <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold shadow-md transition">
        <i class="fa-solid fa-plus"></i>
        <span>Criar Novo Negócio</span>
      </button>
      <div id="homeWorkspacePicker" class="relative w-full sm:w-auto">
        <button id="homeWorkspacePickerButton" type="button" onclick="toggleHomeWorkspaceList()" aria-expanded="false" aria-controls="homeWorkspaceList" class="pazo-secondary w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition">
          <i class="fa-solid fa-layer-group"></i>
          <span>Escolher da lista</span>
          <i class="fa-solid fa-chevron-down text-[10px]" aria-hidden="true"></i>
        </button>
        <div id="homeWorkspaceList" class="hidden absolute top-full right-0 mt-2 z-50 w-full sm:w-80 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171717] p-2 shadow-xl text-left">
          <label for="homeWorkspaceSearch" class="sr-only">Buscar negócio</label>
          <input id="homeWorkspaceSearch" type="search" placeholder="Buscar negócio..." oninput="renderHomeWorkspaceList(this.value)" class="w-full px-3 py-2 mb-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900/50 text-neutral-900 dark:text-white focus:outline-none focus:border-[var(--pazo-accent)]">
          <div id="homeWorkspaceListItems" class="max-h-64 overflow-y-auto space-y-1"></div>
          <button type="button" onclick="closeSelectWorkspaceModal(); openCreateWorkspaceModal()" class="w-full mt-2 pt-2 border-t border-neutral-100 dark:border-neutral-800 text-left text-xs font-bold text-[var(--pazo-accent)]"><i class="fa-solid fa-plus mr-1" aria-hidden="true"></i>Criar novo negócio</button>
        </div>
      </div>
    </div>
  </div>

  <!-- ESTADO COM NEGÓCIO SELECIONADO: PAINEL OPERACIONAL DO NEGÓCIO -->
  <div id="homeWorkspaceActiveContainer" class="${!hasWorkspace ? 'hidden ' : ''}pazo-onboarding-hub max-w-5xl mx-auto space-y-6">
    <section class="pazo-card pazo-welcome">
      <div>
        <p id="businessProfileLabel" class="pazo-eyebrow"></p>
        <h2 id="homeWorkspaceTitle">Painel do Negócio</h2>
        <p id="onboardingStatus" class="pazo-description" aria-live="polite"></p>
        <p id="operationalQuota" class="pazo-field-hint mt-3"></p>
      </div>
      <div class="pazo-welcome-actions">
        <button type="button" onclick="selectNavigationTab('support-simular')" class="pazo-primary">
          Simular atendimento →
        </button>
        <button type="button" onclick="selectNavigationTab('chat')" class="pazo-secondary">
          Abrir conversas →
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
          <span id="readyWhatsapp" class="pazo-readiness-badge is-pending" role="status">Pendente</span>
        </div>
        <p class="pazo-description">Conecte o número da sua clínica pela API Oficial da Meta para responder pacientes automaticamente.</p>
        <div class="pazo-step-actions">
          <button type="button" onclick="selectNavigationTab('settings')" class="pazo-secondary">Configurar WhatsApp</button>
        </div>
      </div>

      <div class="pazo-card pazo-step-card">
        <div class="pazo-step-heading">
          <h3>Treinamento da IA</h3>
          <span id="readyTraining" class="pazo-readiness-badge is-ready" role="status">Pronto ✓</span>
        </div>
        <p class="pazo-description">Personalize preços, procedimentos, regras de atendimento e orientações para a inteligência artificial.</p>
        <div class="pazo-step-actions">
          <button type="button" onclick="selectNavigationTab('config')" class="pazo-secondary">Editar treinamento</button>
        </div>
      </div>

      <div class="pazo-card pazo-step-card">
        <div class="pazo-step-heading">
          <h3>Agenda e equipe</h3>
          <span id="readyAgenda" class="pazo-readiness-badge is-ready" role="status">Pronto ✓</span>
        </div>
        <p class="pazo-description">Gerencie a equipe de profissionais, horários de expediente, intervalos e bloqueios da agenda.</p>
        <div class="pazo-step-actions">
          <button type="button" onclick="selectNavigationTab('agenda')" class="pazo-secondary">Acessar agenda</button>
        </div>
      </div>
    </section>

    <!-- Elementos operacionais em segundo plano (ocultos da interface visual) -->
    <div id="legacyActivationContainer" class="hidden" style="display: none !important;" aria-hidden="true">
      <button id="prepareTrialBtn" type="button" onclick="onboardingAction('prepare')"></button>
      <button id="reviewTrainingBtn" type="button" onclick="onboardingAction('review-training')"></button>
      <details id="agendaModeDetails">
        <summary>Configuração do modo de agenda</summary>
        <select id="scheduleMode" aria-label="Forma de uso da agenda" onchange="updateScheduleExplanation()">
          <option value="pazo">Minha agenda principal ficará no Pazo</option>
          <option value="dedicated">Vou reservar períodos exclusivos para o Pazo</option>
          <option value="external_manual">Vou atualizar as ocupações de outra agenda</option>
        </select>
        <p id="scheduleExplanation">Cadastre e mantenha seus compromissos na agenda do Pazo.</p>
        <label id="maintenanceAcknowledgedLabel" class="hidden"><input type="checkbox" id="maintenanceAcknowledged"></label>
        <button id="saveAgendaReadinessBtn" type="button" onclick="onboardingAction('agenda',{mode:document.getElementById('scheduleMode').value,maintenanceAcknowledged:document.getElementById('maintenanceAcknowledged').checked})"></button>
      </details>
      <section id="activationSection" class="hidden" style="display: none !important;">
        <p id="activationSummary"></p>
        <div id="activationProgress" role="progressbar" aria-label="Etapas de preparação concluídas" aria-valuemin="0" aria-valuemax="3" aria-valuenow="0"><span></span></div>
        <p id="trialTerms" class="hidden"></p>
        <label><input type="checkbox" id="activationAcknowledged"><span id="activationAcknowledgmentText"></span></label>
        <button id="activateTrialBtn" type="button" onclick="activateOperationalTrial()"></button>
        <p id="activationAvailability"></p>
      </section>
    </div>
  </div>
</main>`;
}

export const INBOX_HOME_VIEW_HTML = inboxHomeViewHtml(true, false);
export const INBOX_ONBOARDING_VIEW_HTML = INBOX_HOME_VIEW_HTML;
