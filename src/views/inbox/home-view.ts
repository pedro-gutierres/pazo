export function inboxHomeViewHtml(isHidden: boolean = true, hasWorkspace: boolean = true) {
  return `
<main id="viewOnboarding" class="${isHidden ? 'hidden ' : ''}flex-1 overflow-y-auto">
  <!-- ESTADO SEM WORKSPACE SELECIONADO (HOME INICIAL) -->
  <div id="homeNoWorkspaceState" class="${hasWorkspace ? 'hidden ' : ''}max-w-2xl mx-auto py-16 px-4 text-center">
    <div class="w-16 h-16 rounded-2xl bg-neutral-100 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-2xl text-neutral-400 dark:text-neutral-300 mb-6 mx-auto shadow-sm">
      <i class="fa-solid fa-cubes-stacked"></i>
    </div>
    <h2 class="text-2xl font-extrabold text-neutral-900 dark:text-white tracking-tight">Selecione ou crie um workspace para começar</h2>
    <p class="text-neutral-500 dark:text-neutral-400 text-sm mt-3 max-w-md mx-auto leading-relaxed">
      Cada workspace é vinculado a um sistema de automação independente com sua própria IA, conversas, agenda e conexão de WhatsApp.
    </p>

    <div class="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
      <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold shadow-md transition">
        <i class="fa-solid fa-plus"></i>
        <span>Criar Novo Workspace</span>
      </button>
      <button type="button" onclick="openSelectWorkspaceModal()" class="pazo-secondary w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition">
        <i class="fa-solid fa-layer-group"></i>
        <span>Escolher da lista</span>
      </button>
    </div>

    <!-- Lista rápida de workspaces acessíveis no estado vazio -->
    <div id="homeWorkspacesCardsSection" class="hidden mt-12 text-left border-t border-neutral-100 dark:border-neutral-800/80 pt-8">
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-xs font-bold text-neutral-400 uppercase tracking-wider">Seus workspaces disponíveis</h3>
        <span id="homeWorkspacesBadgeCount" class="text-xs text-neutral-500 font-mono"></span>
      </div>
      <div id="homeWorkspacesCardsGrid" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <!-- Preenchido dinamicamente se houver workspaces -->
      </div>
    </div>
  </div>

  <!-- ESTADO COM WORKSPACE SELECIONADO (RELATÓRIO INFORMACIONAL E ETAPAS DO WORKSPACE) -->
  <div id="homeWorkspaceActiveContainer" class="${!hasWorkspace ? 'hidden ' : ''}pazo-onboarding-hub max-w-5xl mx-auto space-y-6">
    <section class="pazo-card pazo-welcome">
      <div><p id="businessProfileLabel" class="pazo-eyebrow"></p><h2>Sua IA já tem um ponto de partida.</h2><p id="onboardingStatus" class="pazo-description" aria-live="polite"></p><p id="operationalQuota" class="pazo-field-hint mt-3"></p></div>
      <div class="pazo-welcome-actions"><button type="button" onclick="selectNavigationTab('support-simular')" class="pazo-primary">Simular meu atendimento →</button><button id="prepareTrialBtn" type="button" onclick="onboardingAction('prepare')" class="pazo-text-button">Preparar atendimento <span aria-hidden="true">→</span></button></div>
    </section>
    <div class="pazo-section-head"><h3>Da simulação ao atendimento real</h3><span class="pazo-field-hint">Personalize no seu ritmo. Ative quando estiver pronto.</span></div>
    <section class="pazo-setup-grid" aria-label="Etapas para ativar o atendimento">
      <div class="pazo-card pazo-step-card"><span class="pazo-step-index">01</span><div class="pazo-step-heading"><h3>Treinamento da IA</h3><span id="readyTraining" class="pazo-readiness-badge is-pending" role="status">Pendente</span></div><p class="pazo-description">Já começamos com um modelo do seu setor. Personalize preços, procedimentos e orientações antes de atender seus pacientes.</p><div class="pazo-step-actions"><button type="button" onclick="selectNavigationTab('config')" class="pazo-secondary">Personalizar treinamento</button><button id="reviewTrainingBtn" type="button" onclick="onboardingAction('review-training')" class="pazo-text-button">Confirmar revisão</button></div></div>
      <div class="pazo-card pazo-step-card"><span class="pazo-step-index">02</span><div class="pazo-step-heading"><h3>Agenda e profissionais</h3><span id="readyAgenda" class="pazo-readiness-badge is-pending" role="status">Pendente</span></div><p class="pazo-description">Sua agenda Pazo começa com um profissional e horários de exemplo. Revise a equipe, os expedientes e os horários ocupados.</p><div class="pazo-step-actions"><button type="button" onclick="selectNavigationTab('agenda')" class="pazo-secondary">Ver horários e equipe</button></div></div>
      <div class="pazo-card pazo-step-card"><span class="pazo-step-index">03</span><div class="pazo-step-heading"><h3>WhatsApp Oficial</h3><span id="readyWhatsapp" class="pazo-readiness-badge is-pending" role="status">Pendente</span></div><p class="pazo-description">Conecte o número da clínica pela API Oficial da Meta. Com as etapas prontas, você pode ativar o atendimento do seu plano.</p><div class="pazo-step-actions"><button type="button" onclick="selectNavigationTab('settings')" class="pazo-secondary">Conectar número da clínica</button></div></div>
    </section>
    <details id="agendaModeDetails" class="pazo-card pazo-disclosure pazo-agenda-mode">
      <summary>Usar agenda externa ou reservar horários? <span class="pazo-field-hint">Configuração do modo de agenda</span></summary>
      <div class="pazo-disclosure-content pazo-agenda-mode-fields">
        <h3>Como você vai usar a agenda?</h3><p class="pazo-description">Escolha a rotina que manterá os horários oferecidos pela IA atualizados. Para usar outra agenda, confirme como manterá as ocupações em dia.</p>
        <label class="pazo-field" for="scheduleMode">Forma de uso</label>
        <select id="scheduleMode" aria-label="Forma de uso da agenda" onchange="updateScheduleExplanation()"><option value="pazo">Minha agenda principal ficará no Pazo</option><option value="dedicated">Vou reservar períodos exclusivos para o Pazo</option><option value="external_manual">Vou atualizar as ocupações de outra agenda</option></select>
        <p id="scheduleExplanation" class="pazo-field-hint">Cadastre e mantenha seus compromissos na agenda do Pazo.</p>
        <label id="maintenanceAcknowledgedLabel" class="pazo-checkbox-line hidden"><input type="checkbox" id="maintenanceAcknowledged">Vou manter os períodos reservados ou atualizar as ocupações sempre que houver mudanças na outra agenda.</label>
        <button id="saveAgendaReadinessBtn" type="button" onclick="onboardingAction('agenda',{mode:document.getElementById('scheduleMode').value,maintenanceAcknowledged:document.getElementById('maintenanceAcknowledged').checked})" class="pazo-secondary">Confirmar agenda pronta</button>
      </div>
    </details>
    <section id="activationSection" class="pazo-card pazo-activation-card space-y-4">
      <div class="pazo-section-head"><div><p class="pazo-eyebrow">VOCÊ DECIDE QUANDO COMEÇAR</p><h3>Ative seu atendimento no WhatsApp</h3></div><button type="button" class="pazo-inline-help" aria-label="Entender a ativação" data-pazo-help="Você pode simular uma conversa em Suporte. A IA começa a responder no WhatsApp quando você confirma a ativação aqui.">?</button></div>
      <p id="activationSummary" class="pazo-description" aria-live="polite"></p><div id="activationProgress" class="pazo-activation-progress" role="progressbar" aria-label="Etapas de preparação concluídas" aria-valuemin="0" aria-valuemax="3" aria-valuenow="0"><span></span></div>
      <p id="trialTerms" class="pazo-note hidden">7 dias ou 100 respostas da IA, o que acontecer primeiro. Sem cartão e sem cobrança automática. Custos da Meta são separados.</p>
      <label class="pazo-checkbox-line"><input type="checkbox" id="activationAcknowledged"><span id="activationAcknowledgmentText">Autorizo o atendimento pelo número conectado.</span></label>
      <div class="pazo-activation-actions"><button id="activateTrialBtn" type="button" onclick="activateOperationalTrial()" class="pazo-primary">Ativar atendimento</button><p id="activationAvailability" class="pazo-field-hint"></p></div>
    </section>
  </div>
</main>`;
}

export const INBOX_HOME_VIEW_HTML = inboxHomeViewHtml(true, false);
export const INBOX_ONBOARDING_VIEW_HTML = INBOX_HOME_VIEW_HTML;
