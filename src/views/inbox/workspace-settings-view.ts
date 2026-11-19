import { workspaceNicheOptions } from "./workspace-niches";

// Visual da Página de Configurações do Negócio
export const INBOX_WORKSPACE_SETTINGS_VIEW_HTML = `
<main id="viewWorkspaceSettings" class="hidden flex-1 overflow-y-auto p-4 lg:p-8 relative">
  <!-- GATE QUANDO NENHUM NEGÓCIO ESTÁ SELECIONADO -->
  <div id="viewWorkspaceSettingsNoWsGate" class="pazo-no-ws-gate hidden">
    <div class="max-w-md w-full space-y-3 text-center">
      <div class="w-14 h-14 rounded-2xl bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-xl text-neutral-400 mx-auto mb-2"><i class="fa-solid fa-cubes-stacked"></i></div>
      <h2 class="text-xl font-bold text-neutral-900 dark:text-white">Selecione ou crie um negócio para começar</h2>
      <p class="text-xs text-neutral-500 dark:text-neutral-400">Esta tela gerencia as permissões e dados do negócio selecionado.</p>
      <div class="pt-2 flex items-center justify-center gap-2">
        <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-plus mr-1"></i> Criar novo negócio</button>
        <button type="button" onclick="openSelectWorkspaceModal()" class="pazo-secondary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-layer-group mr-1"></i> Escolher negócio</button>
      </div>
    </div>
  </div>
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <!-- Cabeçalho -->
    <div class="pazo-page-heading flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        <h2 id="wsSettingsHeading" class="text-xl font-bold text-neutral-900 dark:text-white flex items-center gap-2.5">
          <i class="fa-solid fa-gear text-emerald-500 text-lg"></i>
          <span>Configurações do Negócio</span>
        </h2>
        <p class="pazo-description text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          Dados e políticas compartilhados por todos os canais de atendimento, além dos acessos da equipe.
        </p>
      </div>
    </div>

    <!-- Card: Informações do Negócio -->
    <section class="pazo-card p-6 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-sm space-y-5 text-xs">
      <div class="flex items-center justify-between border-b border-neutral-100 dark:border-neutral-800 pb-3">
        <h3 class="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-cube text-neutral-400"></i>
          <span>Dados do Negócio</span>
        </h3>
        <button type="button" onclick="loadWorkspaceSettingsView()" class="pazo-text-button text-xs">Atualizar</button>
      </div>

      <form class="space-y-3" onsubmit="handleUpdateWorkspaceName(event)">
        <label class="pazo-field">Nome do negócio<input id="wsEditName" required minlength="2" maxlength="120"></label>
        <label class="pazo-field">Nicho do negócio<select id="wsEditNiche">${workspaceNicheOptions}</select></label>
        <label class="flex items-center gap-2"><input type="checkbox" id="wsEditAgenda"> Agenda e Profissionais</label>
        <label class="flex items-center gap-2"><input type="checkbox" id="wsEditTracking"> Tráfego &amp; Integrações</label>
        <label class="flex items-center gap-2"><input type="checkbox" id="wsEditCrm"> Funil (CRM)</label>
        <label class="flex items-center gap-2"><input type="checkbox" id="wsEditFollowup"> Follow-up automático</label>
        <button id="btnSaveWsName" type="submit" class="pazo-primary">Salvar</button>
      </form>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
        <div class="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800">
          <p class="pazo-field-hint">Adm</p>
          <p id="wsStatOwner" class="text-xs font-bold mt-1 text-neutral-900 dark:text-white">—</p>
          <p id="wsStatOwnerEmail" class="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 break-all"></p>
        </div>
        <div class="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800">
          <p class="pazo-field-hint">Criado em</p>
          <p id="wsStatCreatedAt" class="text-xs font-semibold mt-1 text-neutral-900 dark:text-white">—</p>
        </div>
      </div>
    </section>

    <section id="businessConfiguration" class="space-y-6">
      <h3 class="text-lg font-bold">Dados e políticas do negócio</h3>
      <details id="businessRegistrationDetails" class="pazo-card"><summary class="text-sm font-semibold">Dados cadastrais do negócio</summary><div class="pazo-disclosure-content"><form id="clinicProfileForm" onsubmit="handleSaveClinicProfile(event)"
          class="lg:col-span-7 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-6 shadow-sm space-y-4 text-xs">
          <div class="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
            <div>
              <h3 class="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <i class="fa-solid fa-hospital text-neutral-500"></i>
                <span>Dados cadastrais do negócio</span>
              </h3>
              <p class="text-[11px] text-neutral-500 dark:text-neutral-400">Informações empresariais, CNPJ e contato administrativo da sua conta.</p>
            </div>
          </div>

          <div id="profileStaffReadOnlyNotice" class="hidden p-3 rounded-xl bg-neutral-100 dark:bg-neutral-800/70 border border-neutral-200 dark:border-neutral-700 text-[11px] text-neutral-600 dark:text-neutral-300 flex items-center gap-2">
            <i class="fa-solid fa-lock text-amber-500"></i>
            <span>Somente leitura: apenas administradores da clínica podem alterar os dados cadastrais. Você pode alterar sua própria senha ao lado.</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <input type="hidden" id="spClinicName">
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Razão Social</label>
              <input type="text" id="spLegalName" maxlength="160" placeholder="Ex: Studio Norte LTDA"
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-[var(--pazo-accent)]">
            </div>
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">CNPJ ou CPF</label>
              <input type="text" id="spCnpj" maxlength="25" placeholder="00.000.000/0001-00"
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 rounded-xl font-mono focus:outline-none focus:border-[var(--pazo-accent)]">
            </div>
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Responsável pela Conta</label>
              <input type="text" id="spResponsibleName" maxlength="120" placeholder="Ex: Dra. Fernanda Alves"
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-[var(--pazo-accent)]">
            </div>
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">WhatsApp / Tel. Administrativo</label>
              <input type="text" id="spAdminPhone" maxlength="30" placeholder="(11) 99999-9999"
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-[var(--pazo-accent)]">
            </div>
            <div class="sm:col-span-2">
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">E-mail Administrativo / Financeiro</label>
              <input type="email" id="spContactEmail" maxlength="160" placeholder="financeiro@suaclinica.com.br"
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-[var(--pazo-accent)]">
            </div>
          </div>

          <div class="flex items-center justify-end pt-3 border-t border-neutral-100 dark:border-neutral-800">
            <button type="submit" id="btnSaveClinicProfile"
              class="px-5 py-2.5 rounded-xl pazo-filled disabled:opacity-50 font-bold shadow-sm transition flex items-center gap-2">
              <i class="fa-solid fa-floppy-disk"></i>
              <span>Salvar cadastro</span>
            </button>
          </div>
        </form></div></details>
      <form id="businessConfigForm" onsubmit="event.preventDefault(); saveBusinessConfig();" oninput="updateTrainingValidationHighlights()" onchange="updateTrainingValidationHighlights()" class="space-y-6">
        <div id="configCrucialStatusBanner" class="hidden pazo-note"></div>
        <!-- CARD 1: IDENTIDADE DA CLÍNICA & RESPONSÁVEL TÉCNICO -->
        <details class="pazo-training-section" open><summary>Identidade e tom da conversa</summary><div class="pazo-training-body">

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label class="pazo-field">Nome do negócio<input type="text" id="cfgClinicName" maxlength="120"></label>
            <div data-health-only class="hidden">
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Doutor(a) Responsável Técnico</label>
              <input type="text" id="cfgDoctorName" placeholder="Ex: Dra. Fernanda Alves"
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 rounded-xl text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)]">
            </div>
            <label class="pazo-field">Especialidades do negócio<input type="text" id="cfgSpecialties" placeholder="Ex: Ortodontia, Harmonização Orofacial"></label>
            <div data-health-only class="hidden">
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Registro Profissional (CRO / CRM)</label>
              <input type="hidden" id="cfgDoctorCro"><div id="trainingCouncil"></div>
            </div>

          </div>
        </div></details>

        <!-- CARD 2: CATÁLOGO DE PROCEDIMENTOS (ODONTO + ESTÉTICA) -->
        <details class="pazo-training-section" open><summary>Serviços / Ofertas</summary><div class="pazo-training-body">

          <!-- CARD EXCLUSIVO: AVALIAÇÃO INICIAL / CONSULTA -->
          <div id="cardInitEvalContainer" data-agenda-only class="p-5 rounded-2xl border-2 border-neutral-500/30 bg-neutral-50/40 dark:bg-neutral-950/20 space-y-3 transition-all">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2.5">
                <div class="w-8 h-8 rounded-xl bg-neutral-500 text-white flex items-center justify-center text-sm font-bold shadow-sm shadow-neutral-500/20">
                  <i class="fa-solid fa-stethoscope"></i>
                </div>
                <div>
                  <h4 class="text-xs font-bold text-neutral-900 dark:text-white uppercase tracking-wider">Atendimento inicial</h4>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
              <div>
                <label id="lblCfgInitEvalDuration" class="block font-semibold text-[11px] mb-1 text-neutral-700 dark:text-neutral-300 flex items-center justify-between">
                  <span>Duração do atendimento inicial</span>
                  <span id="badgeCfgInitEvalDuration" class="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-500/15 text-rose-600 dark:text-rose-400">* Obrigatório</span>
                </label>
                <select id="cfgInitEvalDuration" aria-label="Duração do atendimento inicial"></select>
                <p id="errCfgInitEvalDuration" class="hidden text-[11px] font-bold text-rose-600 dark:text-rose-400 mt-1"></p>
              </div>
              <div>
                <label class="block font-semibold text-[11px] mb-1 text-neutral-700 dark:text-neutral-300">
                  Preço do atendimento inicial
                  <span class="text-[10px] text-amber-600 dark:text-amber-400 font-normal ml-1">*(Deixe vazio se for gratuita)*</span>
                </label>
                <input type="text" id="cfgInitEvalPrice" placeholder="Valor ou condição da avaliação"
                  class="w-full px-3 py-2 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs text-neutral-900 dark:text-white focus:outline-none focus:border-[var(--pazo-accent)]">
              </div>
            </div>

            <div>
              <label class="block font-semibold text-[11px] mb-1 text-neutral-700 dark:text-neutral-300">Como funciona o atendimento inicial?</label>
              <textarea id="cfgInitEvalDetails" rows="3" placeholder="Descreva o atendimento inicial."
                class="w-full px-3 py-2 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs text-neutral-900 dark:text-white focus:outline-none focus:border-[var(--pazo-accent)] leading-relaxed resize-none"></textarea>
            </div>
          </div>

          <!-- ALERTA EM VERMELHO DE PROCEDIMENTOS SEM NOME/DURAÇÃO -->
          <div id="proceduresCrucialAlert" class="hidden p-3.5 rounded-xl border-2 border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2"></div>

          <div class="space-y-3">
            <button type="button" class="pazo-secondary" onclick="addNewProcedureRow('general')">Adicionar serviço ou oferta</button>
            <div id="generalServicesList" class="space-y-2"></div>
          </div>

          <!-- SEÇÃO 1: ODONTOLOGIA -->
          <div class="space-y-3">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-neutral-600 dark:text-neutral-400 flex items-center gap-1.5">
                <i class="fa-solid fa-tooth"></i> Procedimentos Odontológicos
              </span>
              <button type="button" onclick="addNewProcedureRow('odonto')"
                class="px-3 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950/60 hover:bg-neutral-100 dark:hover:bg-neutral-900/60 text-neutral-700 dark:text-neutral-300 font-bold text-xs flex items-center gap-1.5 transition border border-neutral-200 dark:border-neutral-800/60">
                <i class="fa-solid fa-plus text-[10px]"></i>
                <span>Adicionar serviço</span>
              </button>
            </div>

            <!-- LISTA VERTICAL DE ODONTO -->
            <div id="odontoList" class="space-y-2">
              <!-- Linhas geradas dinamicamente via JS -->
            </div>
          </div>

          <!-- SEÇÃO 2: ESTÉTICA OROFACIAL & CORPORAL -->
          <div class="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-3">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-neutral-600 dark:text-neutral-400 flex items-center gap-1.5">
                <i class="fa-solid fa-wand-magic-sparkles"></i> Procedimentos de Estética & Harmonização
              </span>
              <button type="button" onclick="addNewProcedureRow('estetica')"
                class="px-3 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950/60 hover:bg-neutral-100 dark:hover:bg-neutral-900/60 text-neutral-700 dark:text-neutral-300 font-bold text-xs flex items-center gap-1.5 transition border border-neutral-200 dark:border-neutral-800/60">
                <i class="fa-solid fa-plus text-[10px]"></i>
                <span>Adicionar serviço</span>
              </button>
            </div>

            <!-- LISTA VERTICAL DE ESTÉTICA -->
            <div id="esteticaList" class="space-y-2">
              <!-- Linhas geradas dinamicamente via JS -->
            </div>
          </div>
        </div></details>

        <!-- CARD 4: FORMAS DE PAGAMENTO, PARCELAMENTO & CONVÊNIOS (12 LINHAS) -->
        <details class="pazo-training-section"><summary>Pagamento e convênios</summary><div class="pazo-training-body">

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Condições de Pagamento & Parcelamento</label>
              <p class="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">Descontos no Pix/à vista, parcelas no cartão, boleto ou financiamento.</p>
              <input type="hidden" id="cfgPaymentMethods"><div id="trainingPayments"></div>
            </div>
            <div data-health-only class="hidden">
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Política de Convênios & Reembolso</label>
              <p class="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">Particular exclusivo com recibo para reembolso ou convênios atendidos.</p>
              <input type="hidden" id="cfgInsurance"><div id="trainingInsurance"></div>
            </div>
          </div>
        </div></details>

        <!-- CARD 5: HORÁRIOS, LOCALIZAÇÃO & ESTACIONAMENTO (6 LINHAS) -->
        <details class="pazo-training-section" open><summary>Horários e localização</summary><div class="pazo-training-body">

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div class="pazo-training-hours-column">
              <div class="flex items-center justify-between mb-1">
                <label id="lblCfgHours" class="block font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-2">
                  <span>Horários e Dias de Atendimento</span>
                  <span id="badgeCfgHours" class="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-500/15 text-rose-600 dark:text-rose-400">* Obrigatório</span>
                </label>
                <label class="flex items-center gap-1.5 cursor-pointer text-neutral-600 dark:text-neutral-400 font-bold text-[11px]">
                  <input type="checkbox" id="cfgHolidayService" class="rounded text-[var(--pazo-accent)] focus:ring-0">
                  <span>Atende em Feriados</span>
                </label>
              </div>
              <input type="hidden" id="cfgHours"><div id="trainingSchedule"></div><p id="trainingScheduleError" class="pazo-field-hint" role="status"></p>
              <p id="errCfgHours" class="hidden text-[11px] font-bold text-rose-600 dark:text-rose-400 mt-1"></p>
            </div>
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Tolerância para Atrasos & Políticas de Comparecimento</label>
              <select id="cfgDelayTolerance" aria-label="Tolerância para atrasos"></select>
            </div>
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Endereço Completo & Pontos de Referência</label>
              <textarea id="cfgAddress" rows="3" placeholder="Endereço completo e uma referência, se necessário."
                class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 rounded-xl text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)] leading-relaxed"></textarea>
            </div>
            <div>
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Estacionamento, Valet & Logística de Chegada</label>
              <input type="hidden" id="cfgParking"><div id="trainingParking"></div>
            </div>
          </div>
        </div></details>

        <!-- CARD 6: REGRAS DE OURO CLÍNICAS & SEGURANÇA JURÍDICA (ESPAÇO AMPLO) -->
        <details class="pazo-training-section"><summary>Orientações e limites</summary><div class="pazo-training-body">

          <div class="space-y-4 text-xs">
            <div data-health-only class="hidden">
              <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Regras Clínicas Especiais, Contraindicações & Prioridades</label>
              <p class="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">Orientações de biossegurança que a IA deve respeitar rigidamente antes de agendar qualquer tratamento.</p>
              <textarea id="cfgClinicalRules" rows="4" placeholder="Informe os limites do atendimento e o que precisa ser encaminhado à equipe."
                class="w-full px-3.5 py-3 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 rounded-xl text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)] leading-relaxed"></textarea>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Contato da equipe humana / urgências</label>
                <p class="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">Contato que a IA pode compartilhar quando a pessoa precisar falar com a equipe.</p>
                <textarea id="cfgEmergencyContact" rows="3" placeholder="Nome, telefone e horário do contato de apoio."
                  class="w-full px-3.5 py-3 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 rounded-xl text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)] leading-relaxed"></textarea>
              </div>
              <div>
                <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300">Descrição e diferenciais do negócio</label>
                <p class="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">Equipamentos e comodidades. Revise este campo se foi preenchido antes da separação: instruções de conversa devem ir para Parâmetros do WhatsApp.</p>
                <textarea id="cfgExtra" rows="3" placeholder="Outras informações relevantes para quem procura seu atendimento."
                  class="w-full px-3.5 py-3 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 rounded-xl text-neutral-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)] leading-relaxed"></textarea>
              </div>
            </div>
          </div>
        </div></details>

        ${[
          ['qualification_questions', 'Perguntas de Qualificação', 'A IA coleta as respostas ao longo da conversa, uma pergunta por vez.', 'Adicionar pergunta', 10],
          ['objections', 'Objeções Comuns', 'Defina como a IA deve responder às objeções mais frequentes.', 'Adicionar objeção', 20],
          ['faq_items', 'Base de Conhecimento (FAQ)', 'Cadastre respostas que a IA pode usar no atendimento.', 'Adicionar pergunta', 30],
        ].map(([key, title, hint, action, limit]) => `
          <details class="pazo-training-section"><summary>${title}</summary><div class="pazo-training-body space-y-3">
            <p class="pazo-field-hint">${hint} Até ${limit} itens.</p>
            <div data-playbook-list="${key}" class="space-y-2"></div>
            <button type="button" class="pazo-secondary" data-playbook-add="${key}">${action}</button>
          </div></details>`).join('')}
        <div class="pazo-save-bar"><button type="submit" id="btnSaveBusinessConfig" class="pazo-primary"><span id="btnSaveBusinessConfigText">Salvar dados do negócio</span></button></div>
      </form>
      <section data-agenda-only class="pazo-card space-y-3"><div class="pazo-section-head"><h3>Profissionais e agendas</h3><button type="button" onclick="selectNavigationTab('agenda')" class="pazo-text-button">Gerenciar na Agenda</button></div><div id="businessProfessionalsList" data-agenda-only class="text-xs text-neutral-500">Carregando profissionais...</div></section>
    </section>
    <details id="workspaceTemplateTools" class="pazo-card hidden">
      <summary class="text-sm font-semibold">Templates do negócio</summary>
      <div class="pazo-disclosure-content grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
        <form id="saveWorkspaceTemplateForm" class="space-y-3">
          <label class="pazo-field">Nome do template<input name="name" required maxlength="120"></label>
          <label class="pazo-field">Descrição (opcional)<textarea name="description" rows="2" maxlength="500"></textarea></label>
          <button type="submit" class="pazo-primary">Salvar como Template</button>
        </form>
        <form id="applyWorkspaceTemplateForm" class="space-y-3">
          <label class="pazo-field">Aplicar template salvo
            <select id="applyWorkspaceTemplate" required disabled><option value="">Selecionar template</option></select>
          </label>
          <p class="pazo-field-hint">O template substitui o playbook, o nicho e os módulos e pausa a IA para revisão.</p>
          <p id="applyWorkspaceTemplateStatus" class="pazo-field-hint" aria-live="polite"></p>
          <button type="submit" class="pazo-secondary" disabled>Aplicar template</button>
        </form>
      </div>
    </details>
    <!-- Card: Gestão de Acessos de Outros Usuários -->
    <section class="pazo-card p-6 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-sm space-y-6 text-xs">
      <div>
        <h3 class="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-users text-neutral-400"></i>
          <span>Gerenciar Acesso de Outros Usuários</span>
        </h3>
        <p class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          Convide outras pessoas por e-mail. O acesso será liberado quando elas aceitarem o convite na página Conta.
        </p>
      </div>

      <!-- Formulário de Liberação de Acesso -->
      <form id="wsInviteForm" onsubmit="handleInviteWorkspaceMember(event)" class="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800 space-y-3">
        <div class="flex flex-col sm:flex-row items-end gap-3">
          <div class="flex-1 w-full">
            <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300" for="wsInviteEmail">E-mail do Usuário *</label>
            <input type="email" id="wsInviteEmail" required placeholder="pessoa@exemplo.com"
              class="w-full px-3.5 py-2.5 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-emerald-500 text-xs">
          </div>
          <div class="w-full sm:w-44">
            <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300" for="wsInviteRole">Permissão</label>
            <select id="wsInviteRole" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-emerald-500 text-xs">
              <option value="member">Membro</option>
              <option value="admin">Adm</option>
            </select>
          </div>
          <button type="submit" id="btnWsInviteSubmit" class="pazo-primary py-2.5 px-4 text-xs font-bold whitespace-nowrap w-full sm:w-auto inline-flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-user-plus text-[11px]"></i>
            <span>Liberar acesso</span>
          </button>
        </div>
        <div id="wsInviteFeedback" class="hidden p-2.5 rounded-lg text-xs" role="alert"></div>
      </form>

      <!-- Tabela de Usuários com Acesso -->
      <div class="overflow-x-auto custom-scroll">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="bg-neutral-50 dark:bg-neutral-900/60 text-[10px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
              <th class="py-3 px-4 font-bold">Nome</th>
              <th class="py-3 px-4 font-bold">E-mail</th>
              <th class="py-3 px-4 font-bold">Papel</th>
              <th class="py-3 px-4 font-bold">Data</th>
              <th class="py-3 px-4 font-bold text-right">Ação</th>
            </tr>
          </thead>
          <tbody id="wsMembersTableBody" class="divide-y divide-neutral-100 dark:divide-neutral-800/80">
            <tr><td colspan="5" class="py-6 text-center text-neutral-400">Carregando usuários...</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</main>
`;
