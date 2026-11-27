// Visual da Página de Configurações do Negócio
export const INBOX_WORKSPACE_SETTINGS_VIEW_HTML = `
<main id="viewWorkspaceSettings" class="hidden flex-1 overflow-y-auto p-4 lg:p-8 relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <!-- Card: Informações do Negócio -->
    <section class="pazo-card space-y-5 text-xs">
      <div class="flex items-center justify-between border-b border-pazo-line pb-3">
        <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
          <i class="fa-solid fa-cube text-pazo-muted" aria-hidden="true"></i>
          <span>Dados do negócio</span>
        </h3>
        <button type="button" onclick="loadWorkspaceSettingsView()" class="pazo-text-button text-xs">Atualizar</button>
      </div>

      <form class="space-y-4" onsubmit="handleUpdateWorkspaceName(event)">
        <label class="pazo-field">Nome do negócio<input id="wsEditName" required minlength="2" maxlength="120" class="w-full max-w-md"></label>
        <div class="pt-1">
          <label class="pazo-checkbox-line cursor-pointer text-pazo-text">
            <input type="checkbox" id="wsEditHealth" onchange="for (const el of document.querySelectorAll('[data-module=\'health\']')) el.classList.toggle('hidden', !this.checked)">
            <span>O negócio faz parte do nicho de saúde?</span>
          </label>
        </div>
      </form>
    </section>

    <section id="businessConfiguration" class="space-y-6">
      <form id="businessConfigForm" onsubmit="event.preventDefault(); saveBusinessConfig();" oninput="updateTrainingValidationHighlights()" onchange="updateTrainingValidationHighlights()" class="space-y-6">
        <!-- SEÇÃO CONDICIONAL: MÓDULO DE SAÚDE -->
        <details data-module="health" class="pazo-training-section hidden" open><summary>Profissional responsável e saúde</summary><div class="pazo-training-body space-y-4">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label class="pazo-field">Doutor(a) / Responsável Técnico
              <input type="text" id="cfgDoctorName" maxlength="120" placeholder="Ex: Dr. Roberto Silva" class="w-full max-w-md">
            </label>
            <div class="pazo-field">
              <label>Registro profissional (CRO / CRM)</label>
              <input type="hidden" id="cfgDoctorCro"><div id="trainingCouncil"></div>
            </div>
            <div class="pazo-field">
              <label>Planos e convênios</label>
              <input type="hidden" id="cfgInsurance"><div id="trainingInsurance"></div>
            </div>
            <div class="pazo-field">
              <label for="cfgClinicalRules">Regras clínicas e biossegurança</label>
              <textarea id="cfgClinicalRules" rows="3" placeholder="Ex: obrigatório uso de máscara, trazer exames anteriores..." class="w-full leading-relaxed"></textarea>
            </div>
          </div>
        </div></details>

        <!-- Horários, localização e estacionamento -->
        <details class="pazo-training-section" open><summary>Horários e localização</summary><div class="pazo-training-body">

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div class="pazo-training-hours-column">
              <div class="flex items-center justify-between mb-1">
                <label id="lblCfgHours" class="font-semibold text-pazo-text flex items-center gap-2">
                  <span>Horários da equipe</span>
                </label>
                <label class="flex items-center gap-1.5 cursor-pointer text-pazo-muted font-semibold text-[11px]">
                  <input type="checkbox" id="cfgHolidayService">
                  <span>Atende em feriados</span>
                </label>
              </div>
              <p class="pazo-field-hint">Informe quando alguém da equipe pode assumir uma conversa.</p>
              <input type="hidden" id="cfgHours"><div id="trainingSchedule"></div><p id="trainingScheduleError" class="pazo-field-hint" role="status"></p>
            </div>
            <div class="pazo-field">
              <label for="cfgDelayTolerance">Tolerância para atrasos e políticas de comparecimento</label>
              <select id="cfgDelayTolerance" aria-label="Tolerância para atrasos"></select>
            </div>
            <div class="pazo-field">
              <label for="cfgAddress">Endereço completo e pontos de referência</label>
              <textarea id="cfgAddress" rows="3" placeholder="Endereço completo e uma referência, se necessário." class="w-full leading-relaxed"></textarea>
            </div>
            <div class="pazo-field">
              <label>Estacionamento, valet e logística de chegada</label>
              <input type="hidden" id="cfgParking"><div id="trainingParking"></div>
            </div>
          </div>
        </div></details>

        <div class="pt-2"><button type="submit" id="btnSaveBusinessConfig" class="pazo-primary"><span id="btnSaveBusinessConfigText">Salvar dados do negócio</span></button></div>
      </form>
    </section>
    <!-- Card: Gestão de Acessos de Outros Usuários -->
    <section class="pazo-card space-y-5 text-xs">
      <div>
        <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
          <i class="fa-solid fa-users text-pazo-muted" aria-hidden="true"></i>
          <span>Gerenciar acesso de outros usuários</span>
        </h3>
        <p class="text-xs text-pazo-muted mt-1">
          Convide outras pessoas por e-mail. O acesso será liberado quando elas aceitarem o convite na página Conta.
        </p>
      </div>

      <!-- Formulário de Liberação de Acesso -->
      <form id="wsInviteForm" onsubmit="handleInviteWorkspaceMember(event)" class="p-4 rounded-xl bg-pazo-soft border border-pazo-line space-y-3">
        <div class="flex flex-col sm:flex-row items-end gap-3">
          <div class="pazo-field flex-1 w-full">
            <label for="wsInviteEmail">E-mail do usuário *</label>
            <input type="email" id="wsInviteEmail" required placeholder="pessoa@empresa.com" class="w-full">
          </div>
          <div class="pazo-field w-full sm:w-44">
            <label for="wsInviteRole">Permissão</label>
            <select id="wsInviteRole" class="w-full">
              <option value="member">Membro</option>
              <option value="admin">Adm</option>
            </select>
          </div>
          <button type="submit" id="btnWsInviteSubmit" class="pazo-primary whitespace-nowrap w-full sm:w-auto">
            <i class="fa-solid fa-user-plus text-[11px]" aria-hidden="true"></i>
            <span>Liberar acesso</span>
          </button>
        </div>
        <div id="wsInviteFeedback" class="hidden p-2.5 rounded-lg text-xs" role="alert"></div>
      </form>

      <!-- Tabela de Usuários com Acesso -->
      <div class="overflow-x-auto custom-scroll border border-pazo-line rounded-xl">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="bg-pazo-soft text-[11px] text-pazo-muted border-b border-pazo-line">
              <th class="py-3 px-4 font-semibold">Nome</th>
              <th class="py-3 px-4 font-semibold">E-mail</th>
              <th class="py-3 px-4 font-semibold">Papel</th>
              <th class="py-3 px-4 font-semibold">Data</th>
              <th class="py-3 px-4 font-semibold text-right">Ação</th>
            </tr>
          </thead>
          <tbody id="wsMembersTableBody" class="divide-y divide-pazo-line/60">
            <tr><td colspan="5" class="py-6 text-center text-pazo-muted">Carregando usuários…</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</main>
`;
