// Visual da Página de Configurações
const TEAM_HELP = 'Personaliza os textos do painel, exibe ou oculta a gestão de acessos e profissionais da equipe e orienta a IA a se referir ao atendimento de forma individual quando você trabalha sozinho.';
const HEALTH_HELP = 'Ative se você ou o negócio atuam na área da saúde (clínica, consultório, odontologia, estética clínica, psicologia etc.). Isso libera campos de responsável técnico, registro profissional (CRO/CRM), convênios, registro na agenda e ativa travas de segurança clínica na IA.';
const SERVICE_HELP = 'Define se o atendimento é presencial, 100% online ou nos dois formatos, exibindo apenas os campos relevantes e orientando a IA corretamente.';
const PHYSICAL_ADDRESS_HELP = 'Informe se existe um endereço físico (como consultório, loja, sede ou escritório). Se o atendimento presencial for a domicílio ou apenas online sem sede física, selecione Não.';
const HOURS_HELP = 'Define quando os atendimentos podem ser agendados na sua agenda e quando você pode assumir conversas.';
const SOLO_IDENTITY_HELP = 'Escolha "Com o meu próprio nome" se os clientes conhecem você pelo seu nome pessoal. Escolha "Com uma marca / nome comercial" se você atende sob o nome de um estúdio, clínica ou marca própria.';

export const INBOX_WORKSPACE_SETTINGS_VIEW_HTML = `
<main id="viewWorkspaceSettings" class="hidden flex-1 overflow-y-auto p-4 lg:p-8 relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <section id="businessConfiguration" class="space-y-6">
      <form id="businessConfigForm" onsubmit="event.preventDefault(); saveBusinessConfig();" oninput="updateTrainingValidationHighlights()" onchange="updateTrainingValidationHighlights()" class="space-y-6">
        <!-- Faixa superior: Nome do workspace (identificação organizacional) -->
        <section id="wsWorkspaceIdentityCard" class="pazo-card space-y-3 text-xs">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
              <i class="fa-solid fa-layer-group text-pazo-muted" aria-hidden="true"></i>
              <span>Nome do workspace</span>
            </h3>
            <p class="text-[11px] text-pazo-muted m-0">
              Esse nome serve apenas para identificar este espaço de trabalho. Ele não se refere ao seu nome nem ao nome do seu negócio.
            </p>
          </div>
          <label class="pazo-field">
            <span class="pazo-sr-only">Nome do workspace</span>
            <input id="wsEditName" required minlength="2" maxlength="120" placeholder="Ex: Atendimento Principal" class="w-full max-w-md">
          </label>
        </section>

        <!-- Card: Dados (Perfil Dinâmico em Cascata) -->
        <section class="pazo-card space-y-5 text-xs">
          <div class="flex items-center justify-between border-b border-pazo-line pb-3">
            <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
              <i class="fa-solid fa-cube text-pazo-muted" aria-hidden="true"></i>
              <span>Dados</span>
            </h3>
          </div>

          <div class="space-y-5">
            <!-- Pergunta 1: Trabalho sozinho ou equipe (primeiro passo da cascata) -->
            <fieldset id="wsStepTeam" class="space-y-2 border-0 p-0 m-0" data-business-step="team">
              <legend class="font-semibold text-pazo-text flex items-center gap-1.5 mb-2">
                <span>Você trabalha sozinho ou possui equipe?</span>
                <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre estrutura da equipe" data-pazo-help="${TEAM_HELP}" data-pazo-help-hover>?</button>
              </legend>
              <div class="flex flex-wrap gap-3">
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsTeamStructure" value="solo" onchange="syncBusinessSettingsFlow()">
                  <span>Trabalho sozinho</span>
                </label>
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsTeamStructure" value="team" onchange="syncBusinessSettingsFlow()">
                  <span>Possui equipe</span>
                </label>
              </div>
              <div id="wsSoloBlockedNotice" class="hidden p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs leading-relaxed" role="alert" hidden></div>
            </fieldset>

            <!-- Pergunta 2: Nicho de saúde -->
            <fieldset id="wsStepHealth" class="hidden space-y-2 border-0 p-0 m-0 pt-2 border-t border-pazo-line/60" data-business-step="health" hidden>
              <legend class="font-semibold text-pazo-text flex items-center gap-1.5 mb-2">
                <span id="wsHealthQuestionLabel">O negócio faz parte do nicho de saúde?</span>
                <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre nicho de saúde" data-pazo-help="${HEALTH_HELP}" data-pazo-help-hover>?</button>
              </legend>
              <div class="flex flex-wrap gap-3">
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsHealthMode" value="yes" onchange="syncBusinessSettingsFlow()">
                  <span id="wsHealthYesLabel">Sim, faz parte da área de saúde</span>
                </label>
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsHealthMode" value="no" onchange="syncBusinessSettingsFlow()">
                  <span>Não</span>
                </label>
              </div>
            </fieldset>

            <!-- Pergunta 3: Formato de atendimento -->
            <fieldset id="wsStepService" class="hidden space-y-2 border-0 p-0 m-0 pt-2 border-t border-pazo-line/60" data-business-step="service" hidden>
              <legend class="font-semibold text-pazo-text flex items-center gap-1.5 mb-2">
                <span id="wsServiceQuestionLabel">Como o negócio atende os clientes?</span>
                <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre formato de atendimento" data-pazo-help="${SERVICE_HELP}" data-pazo-help-hover>?</button>
              </legend>
              <div class="flex flex-wrap gap-3">
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsServiceMode" value="in_person" onchange="syncBusinessSettingsFlow()">
                  <span>Presencial</span>
                </label>
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsServiceMode" value="online" onchange="syncBusinessSettingsFlow()">
                  <span>Online</span>
                </label>
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsServiceMode" value="hybrid" onchange="syncBusinessSettingsFlow()">
                  <span>Híbrido (presencial e online)</span>
                </label>
              </div>
            </fieldset>

            <!-- Pergunta 4: Endereço físico -->
            <fieldset id="wsStepPhysicalAddress" class="hidden space-y-2 border-0 p-0 m-0 pt-2 border-t border-pazo-line/60" data-business-step="physical_address" hidden>
              <legend class="font-semibold text-pazo-text flex items-center gap-1.5 mb-2">
                <span id="wsPhysicalQuestionLabel">O negócio possui endereço físico?</span>
                <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre endereço físico" data-pazo-help="${PHYSICAL_ADDRESS_HELP}" data-pazo-help-hover>?</button>
              </legend>
              <div class="flex flex-wrap gap-3">
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsHasPhysicalAddress" value="yes" onchange="syncBusinessSettingsFlow()">
                  <span id="wsPhysicalYesLabel">Sim, possui endereço físico</span>
                </label>
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsHasPhysicalAddress" value="no" onchange="syncBusinessSettingsFlow()">
                  <span id="wsPhysicalNoLabel">Não possui endereço físico</span>
                </label>
              </div>
            </fieldset>

            <!-- Pergunta 5: Horários de atendimento (exclusiva do modo Trabalho sozinho) -->
            <fieldset id="wsStepHours" class="hidden space-y-2 border-0 p-0 m-0 pt-2 border-t border-pazo-line/60" data-business-step="hours" hidden>
              <legend class="font-semibold text-pazo-text flex items-center gap-1.5 mb-2">
                <span id="wsHoursQuestionLabel">Como funcionam os seus horários?</span>
                <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre horários de atendimento" data-pazo-help="${HOURS_HELP}" data-pazo-help-hover>?</button>
              </legend>
              <div class="flex flex-wrap gap-3">
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsHoursMode" value="scheduled" onchange="syncBusinessSettingsFlow()">
                  <span>Horários definidos</span>
                </label>
                <label class="pazo-quick-choice cursor-pointer">
                  <input type="radio" name="wsHoursMode" value="always" onchange="syncBusinessSettingsFlow()">
                  <span>Todos os dias / 24 horas</span>
                </label>
              </div>
              <div id="wsHoursAlwaysWarning" class="hidden p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs leading-relaxed" role="status" hidden>
                <strong>Atenção:</strong> com o atendimento 24 horas ativado, a IA poderá agendar serviços e atendimentos presenciais ou online em qualquer dia e horário, inclusive de madrugada.
              </div>
            </fieldset>
          </div>
        </section>

        <!-- SEÇÃO CONDICIONAL: SOBRE VOCÊ (MODO TRABALHO SOZINHO) -->
        <details id="businessSoloSection" class="pazo-training-section hidden" open hidden><summary>Sobre você</summary><div class="pazo-training-body space-y-5 text-xs">
          <fieldset id="soloIdentityModeGroup" class="space-y-2 border-0 p-0 m-0">
            <legend class="font-semibold text-pazo-text flex items-center gap-1.5 mb-2">
              <span>Como você se apresenta para os clientes?</span>
              <button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre nome pessoal ou marca" data-pazo-help="${SOLO_IDENTITY_HELP}" data-pazo-help-hover>?</button>
            </legend>
            <div class="flex flex-wrap gap-3">
              <label class="pazo-quick-choice cursor-pointer">
                <input type="radio" name="wsSoloIdentityMode" value="personal" checked onchange="syncBusinessSettingsFlow()">
                <span>Com o meu próprio nome (marca pessoal)</span>
              </label>
              <label class="pazo-quick-choice cursor-pointer">
                <input type="radio" name="wsSoloIdentityMode" value="brand" onchange="syncBusinessSettingsFlow()">
                <span>Com uma marca / nome comercial</span>
              </label>
            </div>
          </fieldset>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div id="soloBrandNameSlot" class="hidden" hidden></div>
            <label class="pazo-field">Seu nome *
              <input type="text" id="cfgSoloName" maxlength="120" placeholder="Ex: Ana Souza" class="w-full max-w-md">
            </label>
            <div id="soloCouncilSlot" class="hidden" hidden></div>
          </div>

          <div id="soloScheduleSlot" class="hidden space-y-4" hidden>
            <div id="businessScheduleBlock" class="pazo-training-hours-column text-xs hidden" hidden>
              <div class="flex items-center justify-between mb-1">
                <label id="lblCfgHours" class="font-semibold text-pazo-text flex items-center gap-2">
                  <span>Seus horários de atendimento</span>
                </label>
                <div id="soloHolidaySlot">
                  <label id="holidayControlWrap" class="flex items-center gap-1.5 cursor-pointer text-pazo-muted font-semibold text-[11px]">
                    <input type="checkbox" id="cfgHolidayService">
                    <span id="lblHolidayService">Atende em feriados</span>
                  </label>
                </div>
              </div>
              <p id="lblCfgHoursHint" class="pazo-field-hint">Estes horários valem para a sua Agenda e para a IA agendar ou encaminhar conversas.</p>
              <input type="hidden" id="cfgHours"><div id="trainingSchedule"></div><p id="trainingScheduleError" class="pazo-field-hint" role="status"></p>
            </div>
          </div>

          <div id="soloBreakBlock" class="hidden space-y-2.5 pt-2 border-t border-pazo-line/60" hidden>
            <label class="pazo-checkbox-line cursor-pointer text-pazo-text">
              <input type="checkbox" id="cfgSoloBreakEnabled" onchange="syncBusinessSettingsFlow()">
              <span>Você faz pausa para almoço?</span>
            </label>
            <div id="soloBreakFields" class="hidden grid grid-cols-2 gap-3 max-w-xs" hidden>
              <label class="pazo-field" for="cfgSoloBreakStart">Início do almoço
                <input type="time" id="cfgSoloBreakStart" value="12:00" disabled>
              </label>
              <label class="pazo-field" for="cfgSoloBreakEnd">Fim do almoço
                <input type="time" id="cfgSoloBreakEnd" value="13:00" disabled>
              </label>
            </div>
          </div>
        </div></details>

        <!-- SEÇÃO CONDICIONAL: SOBRE O NEGÓCIO (MODO POSSUI EQUIPE) -->
        <details id="businessTeamIdentitySection" class="pazo-training-section hidden" open hidden><summary>Sobre o negócio</summary><div class="pazo-training-body space-y-4 text-xs">
          <div id="teamBusinessNameSlot">
            <div id="businessNameFieldWrap" class="pazo-field">
              <label id="lblBusinessNameField" for="cfgBusinessName">Nome do negócio *</label>
              <input type="text" id="cfgBusinessName" maxlength="120" placeholder="Ex: Clínica Sorriso" class="w-full max-w-md">
            </div>
          </div>
        </div></details>

        <!-- SEÇÃO CONDICIONAL: MÓDULO DE SAÚDE -->
        <details id="businessHealthSection" class="pazo-training-section hidden" open hidden><summary id="businessHealthSummary">Profissional responsável e saúde</summary><div class="pazo-training-body space-y-4">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label id="healthDoctorNameWrap" class="pazo-field">Doutor(a) / Responsável Técnico
              <input type="text" id="cfgDoctorName" maxlength="120" placeholder="Ex: Dr. Roberto Silva" class="w-full max-w-md">
            </label>
            <div id="teamCouncilSlot">
              <div id="councilFieldWrap" class="pazo-field">
                <label id="lblCouncilField">Registro profissional (CRO / CRM)</label>
                <input type="hidden" id="cfgDoctorCro"><div id="trainingCouncil"></div>
              </div>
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

        <!-- SEÇÃO CONDICIONAL: LOCALIZAÇÃO E ATENDIMENTO -->
        <details id="businessOperationSection" class="pazo-training-section hidden" open hidden><summary id="businessOperationSummary">Localização e atendimento</summary><div class="pazo-training-body space-y-5">
          <div id="businessLocationBlock" class="hidden grid grid-cols-1 md:grid-cols-2 gap-4 text-xs" hidden>
            <div id="businessAddressBlock" class="hidden pazo-field" hidden>
              <label for="cfgAddress">Endereço completo e pontos de referência</label>
              <textarea id="cfgAddress" rows="3" placeholder="Endereço completo e uma referência, se necessário." class="w-full leading-relaxed"></textarea>
            </div>
            <div id="businessParkingBlock" class="hidden pazo-field" hidden>
              <label>Estacionamento, valet e logística de chegada</label>
              <input type="hidden" id="cfgParking"><div id="trainingParking"></div>
            </div>
          </div>

          <div id="businessOnlineBlock" class="hidden text-xs" hidden>
            <div class="pazo-field">
              <label for="cfgOnlineServiceDetails">Como funciona o atendimento online e região atendida (opcional)</label>
              <textarea id="cfgOnlineServiceDetails" rows="3" maxlength="600" placeholder="Ex: atendimento para todo o Brasil via Google Meet, Zoom ou WhatsApp." class="w-full leading-relaxed"></textarea>
            </div>
          </div>

          <div id="businessDelayBlock" class="hidden grid grid-cols-1 md:grid-cols-2 gap-4 text-xs" hidden>
            <div class="pazo-field">
              <label for="cfgDelayTolerance">Tolerância para atrasos e políticas de comparecimento (opcional)</label>
              <select id="cfgDelayTolerance" aria-label="Tolerância para atrasos"></select>
            </div>
          </div>

          <div id="teamHolidaySlot" class="hidden text-xs pt-2 border-t border-pazo-line/60" hidden></div>
        </div></details>

        <div id="businessSaveBar" class="hidden pt-2" hidden><button type="submit" id="btnSaveBusinessConfig" class="pazo-primary"><span id="btnSaveBusinessConfigText">Salvar configurações</span></button></div>
      </form>
    </section>

    <!-- Card: Gestão de Acessos de Outros Usuários -->
    <section id="wsMembersCard" class="pazo-card space-y-5 text-xs hidden" hidden>
      <div>
        <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
          <i class="fa-solid fa-users text-pazo-muted" aria-hidden="true"></i>
          <span>Gerenciar acesso de outros usuários</span>
        </h3>
        <p class="text-xs text-pazo-muted mt-1">
          Convide outras pessoas por e-mail. O acesso será liberado quando elas aceitarem o convite na página Conta.
        </p>
        <p id="wsMembersSoloNotice" class="hidden text-xs text-amber-700 dark:text-amber-400 mt-2" hidden>
          Você selecionou que trabalha sozinho, mas este workspace ainda possui outros usuários ou convites pendentes abaixo. Remova-os para concluir a mudança.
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
