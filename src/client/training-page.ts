import './funnel-channel-form';
import type { SupportedChannel } from '../channels/channels';
import { businessDataBlockers } from '../shared/business-rules';
import type { BotConfig } from '../shared/types';
import { configApi } from './config-api';
import { dashboardState } from './state';

    function requiresSchedulingData(channel?: SupportedChannel) {
      const channels = currentAccess?.channels;
      if (!channels) return currentAccess?.modules?.agenda !== false;
      return channel ? channels[channel].requires_catalog : Object.values(channels).some(item => item.requires_catalog);
    }

    function getMissingListFromConfig(cfg: BotConfig | null, agenda = requiresSchedulingData()) {
      if (!cfg?.clinic_name?.trim()) return ['Nome do negócio'];
      const labels = {
        business_data: 'Horário, serviço ou oferta',
        business_hours: 'Dias e horários da equipe',
        bookable_offer: 'Ao menos um serviço com duração',
      };
      return businessDataBlockers(cfg, agenda).map(blocker => labels[blocker]);
    }

    function isCrucialTrainingComplete(channel?: SupportedChannel) {
      return (channel ? currentAccess?.channels?.[channel]?.readiness?.training : undefined)
        ?? currentAccess?.readiness?.training ?? getMissingListFromConfig(dashboardState.currentConfig).length === 0;
    }

    function goToTrainingAndHighlightMissing() {
      selectNavigationTab('workspace-settings');
      setTimeout(() => {
        updateTrainingValidationHighlights();
        const mainConfig = document.getElementById('viewWorkspaceSettings');
        if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: 'smooth' });
      }, 120);
    }

    function updateTrainingValidationHighlights() {
      const banner = document.getElementById('configCrucialStatusBanner');
      if (!banner) return;
      banner.hidden = true;
      banner.textContent = '';
    }

    function updateCrucialTrainingLockUI() {
      const missingSaved = getMissingListFromConfig(dashboardState.currentConfig, requiresSchedulingData(dashboardState.activeChannel));
      const complete = missingSaved.length === 0;
      const missingText = missingSaved.length > 0
        ? 'Complete em Configurações do Negócio: ' + missingSaved.join(' • ') + '.'
        : 'As informações essenciais estão salvas.';

      // Badge global na sidebar do chat (desativado/oculto)
      const sidebarBadge = document.getElementById('sidebarAiGlobalBadge');
      if (sidebarBadge) {
        sidebarBadge.className = 'hidden';
      }

      // Banner do Chat
      const chatBanner = document.getElementById('chatCrucialLockBanner');
      const chatDetails = document.getElementById('chatCrucialLockDetails');
      if (chatBanner) {
        if (complete || !currentUser?.canManageWorkspace) chatBanner.classList.add('hidden');
        else chatBanner.classList.remove('hidden');
      }
      if (chatDetails) {
        chatDetails.innerText = missingText;
      }

      // Banner da Agenda
      const agendaBanner = document.getElementById('agendaCrucialLockBanner');
      const agendaDetails = document.getElementById('agendaCrucialLockDetails');
      if (agendaBanner) {
        if (complete || !currentUser?.canManageWorkspace) agendaBanner.classList.add('hidden');
        else agendaBanner.classList.remove('hidden');
      }
      if (agendaDetails) {
        agendaDetails.innerText = missingText;
      }

      // Botão da Agenda
      const newAppBtn = document.getElementById('btnNewAppointmentAgenda');
      if (newAppBtn) {
        newAppBtn.title = complete ? 'Criar agendamento' : 'Preencha as informações essenciais para agendar';
      }

      // Botão no card do paciente ativo
      const schedPatientBtn = document.getElementById('btnScheduleThisPatient');
      if (schedPatientBtn && dashboardState.activePhone) {
        schedPatientBtn.disabled = !complete;
        schedPatientBtn.title = complete ? 'Agendar consulta deste paciente' : 'Complete os dados do negócio para agendar';
      }

      if (dashboardState.activePhone) {
        updateAiStatusUI();
      }
      renderConversationList();
      if (typeof applyCommercialLocks === "function") applyCommercialLocks();
    }

    const businessWorkspaceMeta: {
      health?: boolean;
      hasOtherMembersOrInvites: boolean;
      activeProfessionalsCount: number;
      modules?: Record<string, boolean>;
      workspaceLoaded: boolean;
    } = {
      hasOtherMembersOrInvites: false,
      activeProfessionalsCount: 0,
      workspaceLoaded: false,
    };

    function radioValue(name: string): string {
      const checked = document.querySelector(`input[name="${name}"]:checked`);
      return String(checked?.value || '');
    }

    function setRadioValue(name: string, value: string | null) {
      for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
        input.checked = value !== null && input.value === value;
      }
    }

    function soloTransitionBlockerMessage(): string {
      if (businessWorkspaceMeta.activeProfessionalsCount > 1) {
        return 'Este negócio possui mais de 1 profissional ativo na Agenda. Desative os profissionais extras em Agenda → Profissionais antes de mudar para "Trabalho sozinho".';
      }
      if (businessWorkspaceMeta.hasOtherMembersOrInvites) {
        return 'Este negócio ainda possui outros usuários ou convites pendentes abaixo. Remova os acessos extras antes de mudar para "Trabalho sozinho".';
      }
      return '';
    }

    function hasExistingBusinessProfile(cfg: BotConfig | null | undefined): boolean {
      if (!cfg) return businessWorkspaceMeta.health === true || businessWorkspaceMeta.hasOtherMembersOrInvites;
      return Boolean(
        cfg.team_structure
        || cfg.solo_identity_mode
        || cfg.service_mode
        || typeof cfg.has_physical_address === 'boolean'
        || cfg.hours_mode
        || cfg.solo_profile_name?.trim()
        || cfg.hours?.trim()
        || (Array.isArray(cfg.schedule_days) && cfg.schedule_days.some(d => d?.enabled))
        || cfg.address?.trim()
        || cfg.parking?.trim()
        || cfg.online_service_details?.trim()
        || cfg.doctor_name?.trim()
        || cfg.doctor_cro?.trim()
        || cfg.insurance?.trim()
        || cfg.clinical_rules?.trim()
        || businessWorkspaceMeta.health === true
        || businessWorkspaceMeta.hasOtherMembersOrInvites,
      );
    }

    function hydrateBusinessProfileChoices(cfg: BotConfig | null | undefined) {
      if (!document.getElementById('businessConfigForm')) return;
      if (!hasExistingBusinessProfile(cfg)) {
        setRadioValue('wsTeamStructure', null);
        setRadioValue('wsHealthMode', null);
        setRadioValue('wsServiceMode', null);
        setRadioValue('wsHasPhysicalAddress', null);
        setRadioValue('wsHoursMode', null);
        setRadioValue('wsSoloIdentityMode', 'personal');
        syncBusinessSettingsFlow();
        return;
      }

      const healthVal = businessWorkspaceMeta.workspaceLoaded
        ? (businessWorkspaceMeta.health ? 'yes' : 'no')
        : (currentAccess?.modules?.health ? 'yes' : (cfg?.doctor_name || cfg?.doctor_cro || cfg?.clinical_rules ? 'yes' : 'no'));
      const teamVal = cfg?.team_structure || 'team';
      const serviceVal = cfg?.service_mode || 'in_person';
      const physicalVal = typeof cfg?.has_physical_address === 'boolean'
        ? (cfg.has_physical_address ? 'yes' : 'no')
        : (cfg?.address?.trim() || cfg?.parking?.trim() || serviceVal !== 'online' ? 'yes' : 'no');
      const hoursVal = cfg?.hours_mode === 'always' ? 'always' : 'scheduled';
      const identityVal = cfg?.solo_identity_mode
        || (cfg?.clinic_name?.trim() && cfg?.solo_profile_name?.trim() && cfg.clinic_name.trim() !== cfg.solo_profile_name.trim()
          ? 'brand'
          : 'personal');

      setRadioValue('wsTeamStructure', teamVal);
      setRadioValue('wsHealthMode', healthVal);
      setRadioValue('wsServiceMode', serviceVal);
      setRadioValue('wsHasPhysicalAddress', physicalVal);
      setRadioValue('wsHoursMode', hoursVal);
      setRadioValue('wsSoloIdentityMode', identityVal);
      syncBusinessSettingsFlow();
    }

    function setBusinessWorkspaceMeta(meta: {
      health?: boolean;
      hasOtherMembersOrInvites?: boolean;
      activeProfessionalsCount?: number;
      modules?: Record<string, boolean>;
    }) {
      businessWorkspaceMeta.health = meta.health === true;
      businessWorkspaceMeta.hasOtherMembersOrInvites = meta.hasOtherMembersOrInvites === true;
      if (typeof meta.activeProfessionalsCount === 'number') {
        businessWorkspaceMeta.activeProfessionalsCount = meta.activeProfessionalsCount;
      }
      businessWorkspaceMeta.modules = meta.modules;
      businessWorkspaceMeta.workspaceLoaded = true;
      if (dashboardState.currentConfig) {
        hydrateBusinessProfileChoices(dashboardState.currentConfig);
      } else {
        syncBusinessSettingsFlow();
      }
    }

    function setVisible(el: HTMLElement | null, visible: boolean) {
      if (!el) return;
      el.hidden = !visible;
      el.classList.toggle('hidden', !visible);
    }

    function syncBusinessSettingsFlow() {
      const team = radioValue('wsTeamStructure');
      const health = radioValue('wsHealthMode');
      const service = radioValue('wsServiceMode');
      const physical = radioValue('wsHasPhysicalAddress');
      const hours = radioValue('wsHoursMode');
      const soloIdentity = radioValue('wsSoloIdentityMode') || 'personal';

      const isSolo = team === 'solo';
      const isTeam = team === 'team';
      const profileReadyForOp = Boolean(team && health && service && physical);

      // Ordem da cascata: 1) Solo/Equipe → 2) Saúde → 3) Como atende → 4) Endereço físico → 5) Horários (somente Solo)
      setVisible(document.getElementById('wsStepHealth'), Boolean(team));
      setVisible(document.getElementById('wsStepService'), Boolean(team && health));
      setVisible(document.getElementById('wsStepPhysicalAddress'), Boolean(team && health && service));
      setVisible(document.getElementById('wsStepHours'), Boolean(isSolo && profileReadyForOp));

      // Personaliza a linguagem das perguntas para falar diretamente com "você" no modo Trabalho sozinho
      const healthQ = document.getElementById('wsHealthQuestionLabel');
      const healthYes = document.getElementById('wsHealthYesLabel');
      const serviceQ = document.getElementById('wsServiceQuestionLabel');
      const physicalQ = document.getElementById('wsPhysicalQuestionLabel');
      const physicalYes = document.getElementById('wsPhysicalYesLabel');
      const physicalNo = document.getElementById('wsPhysicalNoLabel');
      if (healthQ) healthQ.textContent = isSolo ? 'Você faz parte do nicho de saúde?' : 'O negócio faz parte do nicho de saúde?';
      if (healthYes) healthYes.textContent = isSolo ? 'Sim, faço parte da área de saúde' : 'Sim, faz parte da área de saúde';
      if (serviceQ) serviceQ.textContent = isSolo ? 'Como você atende seus clientes?' : 'Como o negócio atende os clientes?';
      if (physicalQ) physicalQ.textContent = isSolo ? 'Você possui endereço físico?' : 'O negócio possui endereço físico?';
      if (physicalYes) physicalYes.textContent = isSolo ? 'Sim, possuo endereço físico' : 'Sim, possui endereço físico';
      if (physicalNo) physicalNo.textContent = isSolo ? 'Não possuo endereço físico' : 'Não possui endereço físico';

      const soloBlocker = isSolo ? soloTransitionBlockerMessage() : '';
      const soloBlockedNotice = document.getElementById('wsSoloBlockedNotice');
      if (soloBlockedNotice) {
        soloBlockedNotice.textContent = soloBlocker;
        setVisible(soloBlockedNotice, Boolean(soloBlocker));
      }

      const hoursQuestionLabel = document.getElementById('wsHoursQuestionLabel');
      if (hoursQuestionLabel) {
        hoursQuestionLabel.textContent = 'Como funcionam os seus horários?';
      }
      setVisible(document.getElementById('wsHoursAlwaysWarning'), Boolean(isSolo && profileReadyForOp && hours === 'always'));

      const showSchedule = Boolean(isSolo && profileReadyForOp && hours === 'scheduled');
      const showAddress = Boolean(profileReadyForOp && physical === 'yes');
      const showParking = Boolean(showAddress && (service === 'in_person' || service === 'hybrid'));
      const showLocation = showAddress || showParking;
      const showOnline = Boolean(profileReadyForOp && (service === 'online' || service === 'hybrid'));
      const showDelay = profileReadyForOp;

      // Move campo de nome comercial (#businessNameFieldWrap) entre "Sobre você" (marca comercial) e "Sobre o negócio" (equipe)
      const businessNameWrap = document.getElementById('businessNameFieldWrap');
      const soloBrandNameSlot = document.getElementById('soloBrandNameSlot');
      const teamBusinessNameSlot = document.getElementById('teamBusinessNameSlot');
      const lblBusinessNameField = document.getElementById('lblBusinessNameField');
      if (businessNameWrap && soloBrandNameSlot && teamBusinessNameSlot) {
        if (isSolo && soloIdentity === 'brand') {
          if (businessNameWrap.parentElement !== soloBrandNameSlot) soloBrandNameSlot.appendChild(businessNameWrap);
          if (lblBusinessNameField) lblBusinessNameField.textContent = 'Nome da marca / negócio *';
          setVisible(soloBrandNameSlot, true);
        } else {
          if (businessNameWrap.parentElement !== teamBusinessNameSlot) teamBusinessNameSlot.appendChild(businessNameWrap);
          if (lblBusinessNameField) lblBusinessNameField.textContent = 'Nome do negócio *';
          setVisible(soloBrandNameSlot, false);
        }
      }

      // Move registro profissional entre modo Solo (Sobre você) e Equipe (Saúde) sem duplicar IDs
      const councilWrap = document.getElementById('councilFieldWrap');
      const soloCouncilSlot = document.getElementById('soloCouncilSlot');
      const teamCouncilSlot = document.getElementById('teamCouncilSlot');
      const lblCouncilField = document.getElementById('lblCouncilField');
      if (lblCouncilField) {
        lblCouncilField.textContent = isSolo ? 'Seu registro profissional (CRO / CRM)' : 'Registro profissional (CRO / CRM)';
      }
      if (councilWrap && soloCouncilSlot && teamCouncilSlot) {
        if (isSolo && health === 'yes') {
          if (councilWrap.parentElement !== soloCouncilSlot) soloCouncilSlot.appendChild(councilWrap);
          setVisible(soloCouncilSlot, true);
          setVisible(teamCouncilSlot, false);
        } else {
          if (councilWrap.parentElement !== teamCouncilSlot) teamCouncilSlot.appendChild(councilWrap);
          setVisible(soloCouncilSlot, false);
          setVisible(teamCouncilSlot, !isSolo);
        }
      }

      // Move checkbox de feriados entre grade Solo e card de Localização/Atendimento (Equipe)
      const holidayWrap = document.getElementById('holidayControlWrap');
      const soloHolidaySlot = document.getElementById('soloHolidaySlot');
      const teamHolidaySlot = document.getElementById('teamHolidaySlot');
      const lblHolidayService = document.getElementById('lblHolidayService');
      if (holidayWrap && soloHolidaySlot && teamHolidaySlot) {
        if (isTeam) {
          if (holidayWrap.parentElement !== teamHolidaySlot) teamHolidaySlot.appendChild(holidayWrap);
          if (lblHolidayService) lblHolidayService.textContent = 'O negócio atende em feriados';
          setVisible(teamHolidaySlot, profileReadyForOp);
        } else {
          if (holidayWrap.parentElement !== soloHolidaySlot) soloHolidaySlot.appendChild(holidayWrap);
          if (lblHolidayService) lblHolidayService.textContent = 'Atende em feriados';
          setVisible(teamHolidaySlot, false);
        }
      }

      // Card dedicado "Sobre você" (somente em modo solo) e "Sobre o negócio" (somente em modo equipe)
      setVisible(document.getElementById('businessSoloSection'), isSolo);
      setVisible(document.getElementById('businessTeamIdentitySection'), isTeam);
      setVisible(document.getElementById('soloScheduleSlot'), showSchedule);
      setVisible(document.getElementById('businessScheduleBlock'), showSchedule);

      const breakEnabled = (document.getElementById('cfgSoloBreakEnabled') as HTMLInputElement | null)?.checked === true;
      const showBreakBlock = Boolean(isSolo && showSchedule);
      const showBreakFields = Boolean(showBreakBlock && breakEnabled);
      setVisible(document.getElementById('soloBreakBlock'), showBreakBlock);
      setVisible(document.getElementById('soloBreakFields'), showBreakFields);
      const breakStartEl = document.getElementById('cfgSoloBreakStart') as HTMLInputElement | null;
      const breakEndEl = document.getElementById('cfgSoloBreakEnd') as HTMLInputElement | null;
      if (breakStartEl) breakStartEl.disabled = !showBreakFields;
      if (breakEndEl) breakEndEl.disabled = !showBreakFields;

      // Card Saúde
      setVisible(document.getElementById('businessHealthSection'), Boolean(team && health === 'yes'));
      const healthSummary = document.getElementById('businessHealthSummary');
      if (healthSummary) {
        healthSummary.textContent = isSolo ? 'Atendimento clínico e convênios' : 'Profissional responsável e saúde';
      }
      setVisible(document.getElementById('healthDoctorNameWrap'), !isSolo);

      // Card Localização e atendimento
      const showOperation = showLocation || showOnline || showDelay || Boolean(isTeam && profileReadyForOp);
      setVisible(document.getElementById('businessOperationSection'), showOperation);
      const opSummary = document.getElementById('businessOperationSummary');
      if (opSummary) {
        if (showAddress && showOnline) opSummary.textContent = 'Endereço e atendimento online';
        else if (showOnline) opSummary.textContent = 'Atendimento online';
        else if (showAddress) opSummary.textContent = 'Localização e atendimento';
        else opSummary.textContent = 'Atendimento e comparecimento';
      }

      setVisible(document.getElementById('businessLocationBlock'), showLocation);
      setVisible(document.getElementById('businessAddressBlock'), showAddress);
      setVisible(document.getElementById('businessParkingBlock'), showParking);
      setVisible(document.getElementById('businessOnlineBlock'), showOnline);
      setVisible(document.getElementById('businessDelayBlock'), showDelay);

      const readyToSave = isSolo ? Boolean(profileReadyForOp && hours) : profileReadyForOp;
      setVisible(document.getElementById('businessSaveBar'), readyToSave);
      const saveBtn = document.getElementById('btnSaveBusinessConfig') as HTMLButtonElement | null;
      if (saveBtn) saveBtn.disabled = Boolean(soloBlocker);

      const showMembers = isTeam || businessWorkspaceMeta.hasOtherMembersOrInvites;
      setVisible(document.getElementById('wsMembersCard'), showMembers);
      setVisible(document.getElementById('wsMembersSoloNotice'), Boolean(isSolo && businessWorkspaceMeta.hasOtherMembersOrInvites));

      window.pazoUI?.refresh();
    }

    // 6. QUESTIONÁRIO DE CONFIGURAÇÃO & TREINAMENTO DA IA (CATÁLOGO DE SERVIÇOS UNIFICADO)
    async function loadClinicConfig() {
      try {
        const response = await configApi.business();
        if (!response.ok) throw new Error('Não foi possível carregar os dados do negócio.');
        const data = await response.json();
        dashboardState.currentConfig = data.config || {};
        for (const [id, value] of Object.entries({
          cfgBusinessName: dashboardState.currentConfig.clinic_name || '',
          cfgSoloName: dashboardState.currentConfig.solo_profile_name
            || (dashboardState.currentConfig.solo_identity_mode === 'personal' ? dashboardState.currentConfig.clinic_name : '')
            || dashboardState.currentConfig.doctor_name
            || (hasExistingBusinessProfile(dashboardState.currentConfig) ? '' : dashboardState.currentConfig.clinic_name || ''),
          cfgSoloBreakStart: dashboardState.currentConfig.solo_break_start || '12:00',
          cfgSoloBreakEnd: dashboardState.currentConfig.solo_break_end || '13:00',
          cfgDoctorName: dashboardState.currentConfig.doctor_name,
          cfgDoctorCro: dashboardState.currentConfig.doctor_cro,
          cfgInsurance: dashboardState.currentConfig.insurance,
          cfgDelayTolerance: dashboardState.currentConfig.delay_tolerance,
          cfgAddress: dashboardState.currentConfig.address,
          cfgParking: dashboardState.currentConfig.parking,
          cfgClinicalRules: dashboardState.currentConfig.clinical_rules,
          cfgOnlineServiceDetails: dashboardState.currentConfig.online_service_details,
        })) {
          const field = document.getElementById(id);
          if (field) field.value = value || '';
        }

        const soloBreakCheck = document.getElementById('cfgSoloBreakEnabled') as HTMLInputElement | null;
        if (soloBreakCheck) soloBreakCheck.checked = dashboardState.currentConfig.solo_break_enabled === true;

        // Preenche campos
        if (dashboardState.currentConfig.clinic_name) {
          const topBadge = document.getElementById('topClinicNameBadge');
          if (topBadge) topBadge.innerText = dashboardState.currentConfig.clinic_name;
        }
        const cfgHoursEl = document.getElementById('cfgHours') as HTMLInputElement | null;
        if (cfgHoursEl) cfgHoursEl.value = dashboardState.currentConfig.hours || '';
        if (document.getElementById('cfgHolidayService')) {
          (document.getElementById('cfgHolidayService') as HTMLInputElement).checked = !!dashboardState.currentConfig.holiday_service;
        }

        // Renderiza listas verticais detalhadas de procedimentos e atualiza destaques
        loadStructuredTraining(dashboardState.currentConfig);
        hydrateBusinessProfileChoices(dashboardState.currentConfig);
        updateCrucialTrainingLockUI();
        updateTrainingValidationHighlights();

      } catch (err) {
        console.error("Erro ao carregar configurações da clínica:", err);
      }
    }

    async function saveBusinessConfig() {
      const form = document.getElementById('businessConfigForm');
      window.pazoUI.formError(form);
      const wsNameEl = document.getElementById('wsEditName') as HTMLInputElement | null;
      const workspaceName = wsNameEl?.value.trim() || '';
      if (wsNameEl && (workspaceName.length < 2 || workspaceName.length > 120)) {
        window.pazoUI.formError(form, 'O nome do workspace deve ter entre 2 e 120 caracteres.');
        return;
      }

      const healthMode = radioValue('wsHealthMode');
      const teamStructure = radioValue('wsTeamStructure');
      const serviceMode = radioValue('wsServiceMode');
      const hasPhysicalMode = radioValue('wsHasPhysicalAddress');
      const hoursMode = radioValue('wsHoursMode');
      const soloIdentityMode = (radioValue('wsSoloIdentityMode') || 'personal') as 'personal' | 'brand';
      const isSolo = teamStructure === 'solo';
      if (!healthMode || !teamStructure || !serviceMode || !hasPhysicalMode || (isSolo && !hoursMode)) {
        window.pazoUI.formError(form, 'Responda todas as perguntas de perfil antes de salvar.');
        return;
      }

      const isHealth = healthMode === 'yes';
      const hasPhysicalAddress = hasPhysicalMode === 'yes';
      const isScheduled = isSolo && hoursMode === 'scheduled';
      const soloName = ((document.getElementById('cfgSoloName') as any)?.value || '').trim();
      const commercialName = ((document.getElementById('cfgBusinessName') as any)?.value || '').trim();

      if (isSolo) {
        const blocker = soloTransitionBlockerMessage();
        if (blocker) {
          window.pazoUI.formError(form, blocker);
          return;
        }
        if (soloIdentityMode === 'brand' && (commercialName.length < 2 || commercialName.length > 120)) {
          window.pazoUI.formError(form, 'Informe o nome da marca / negócio (entre 2 e 120 caracteres) no card Sobre você.');
          return;
        }
        if (soloName.length < 2 || soloName.length > 120) {
          window.pazoUI.formError(form, 'Informe o seu nome (entre 2 e 120 caracteres) no card Sobre você.');
          return;
        }
      } else if (commercialName.length < 2 || commercialName.length > 120) {
        window.pazoUI.formError(form, 'Informe o nome do negócio (entre 2 e 120 caracteres) no card Sobre o negócio.');
        return;
      }

      const scheduleDays = trainingScheduleDays();
      if (isScheduled && !unstructuredHours) {
        const enabledDays = scheduleDays.filter(d => d.enabled);
        if (isSolo && enabledDays.length === 0) {
          window.pazoUI.formError(form, 'Marque pelo menos um dia de atendimento nos seus horários.');
          return;
        }
        if (enabledDays.some(d => (d.startHour + ':' + d.startMinute) >= (d.endHour + ':' + d.endMinute))) {
          return showToast('Revise os horários: o término deve ser depois do início.', 'amber');
        }
      }

      const soloBreakEnabled = isSolo && isScheduled && ((document.getElementById('cfgSoloBreakEnabled') as any)?.checked === true);
      const soloBreakStart = ((document.getElementById('cfgSoloBreakStart') as any)?.value || '').trim();
      const soloBreakEnd = ((document.getElementById('cfgSoloBreakEnd') as any)?.value || '').trim();
      if (soloBreakEnabled) {
        if (!soloBreakStart || !soloBreakEnd || soloBreakStart >= soloBreakEnd) {
          window.pazoUI.formError(form, 'Informe um intervalo de almoço válido, com início anterior ao término.');
          return;
        }
      }

      const btn = document.getElementById('btnSaveBusinessConfig');
      const btnText = document.getElementById('btnSaveBusinessConfigText');

      if (btnText) btnText.innerText = "Salvando configurações...";
      if (btn) btn.disabled = true;

      const holidayService = (document.getElementById('cfgHolidayService') as any)?.checked || false;
      const attendanceName = isSolo
        ? (soloIdentityMode === 'brand' ? commercialName : soloName)
        : commercialName;

      // Envia apenas os campos dos blocos ativos, preservando no banco dados de blocos atualmente ocultos.
      const businessPayload: Record<string, unknown> = {
        clinic_name: attendanceName,
        team_structure: teamStructure,
        service_mode: serviceMode,
        has_physical_address: hasPhysicalAddress,
        delay_tolerance: (document.getElementById('cfgDelayTolerance') as any)?.value.trim() || null,
      };

      if (isSolo) {
        businessPayload.solo_identity_mode = soloIdentityMode;
        businessPayload.hours_mode = hoursMode;
        businessPayload.solo_profile_name = soloName;
        businessPayload.solo_break_enabled = soloBreakEnabled;
        businessPayload.solo_break_start = soloBreakEnabled ? soloBreakStart : null;
        businessPayload.solo_break_end = soloBreakEnabled ? soloBreakEnd : null;
      } else {
        businessPayload.holiday_service = holidayService;
      }

      if (isHealth) {
        businessPayload.doctor_name = isSolo
          ? soloName
          : ((document.getElementById('cfgDoctorName') as any)?.value.trim() || null);
        businessPayload.doctor_cro = (document.getElementById('cfgDoctorCro') as any)?.value.trim() || null;
        businessPayload.insurance = (document.getElementById('cfgInsurance') as any)?.value.trim() || null;
        businessPayload.clinical_rules = (document.getElementById('cfgClinicalRules') as any)?.value.trim() || null;
      }

      if (hasPhysicalAddress) {
        businessPayload.address = (document.getElementById('cfgAddress') as any)?.value.trim() || null;
        if (serviceMode === 'in_person' || serviceMode === 'hybrid') {
          businessPayload.parking = (document.getElementById('cfgParking') as any)?.value.trim() || null;
        }
      }

      if (serviceMode === 'online' || serviceMode === 'hybrid') {
        businessPayload.online_service_details = (document.getElementById('cfgOnlineServiceDetails') as any)?.value.trim() || null;
      }

      if (isScheduled) {
        if (!unstructuredHours) businessPayload.schedule_days = scheduleDays;
        businessPayload.hours = (document.getElementById('cfgHours') as any)?.value.trim() || null;
        businessPayload.holiday_service = holidayService;
      }

      try {
        const res = await configApi.saveBusiness(businessPayload);
        const data = await res.json();

        if (data.success) {
          const baseModules = businessWorkspaceMeta.modules || currentAccess?.modules || {
            agenda: true,
            tracking: true,
            crm: true,
            followup: false,
          };
          try {
            const wsRes = await fetch('/api/workspace/settings', {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                ...(workspaceName ? { name: workspaceName } : {}),
                modules: {
                  ...baseModules,
                  health: isHealth,
                },
              }),
            });
            if (wsRes.ok) {
              businessWorkspaceMeta.health = isHealth;
              businessWorkspaceMeta.modules = { ...baseModules, health: isHealth };
              businessWorkspaceMeta.workspaceLoaded = true;
              if (isSolo) businessWorkspaceMeta.activeProfessionalsCount = 1;
              if (workspaceName) {
                const topBadge = document.getElementById('topClinicNameBadge');
                if (topBadge) topBadge.innerText = workspaceName;
              }
              if (typeof window.loadSidebarWorkspaces === 'function') {
                await window.loadSidebarWorkspaces();
              }
            }
          } catch (_) {}

          dashboardState.currentConfig = data.config;
          await loadOnboarding();
          if (typeof window.loadProfessionals === 'function') {
            await window.loadProfessionals();
          }
          if (data.config.clinic_name) {
            const topBadge = document.getElementById('topClinicNameBadge');
            if (topBadge) topBadge.innerText = data.config.clinic_name;
          }
          syncBusinessSettingsFlow();
          updateCrucialTrainingLockUI();
          updateTrainingValidationHighlights();

          if (isCrucialTrainingComplete()) {
            showToast("Configurações salvas.", "emerald");
          } else {
            showToast("Salvo! Confira os dados básicos antes de ativar a IA.", "amber");
            const mainConfig = document.getElementById('viewWorkspaceSettings');
            if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: 'smooth' });
          }
        } else {
          window.pazoUI.formError(form, data.error || "Não foi possível salvar as configurações.");
        }
      } catch (err) {
        window.pazoUI.formError(form, err.message || "Não foi possível salvar as configurações.");
      } finally {
        if (btnText) btnText.innerText = "Salvar configurações";
        if (btn) btn.disabled = false;
      }
    }

// Structured training controls keep the textual BotConfig contract used by prompt.ts.
const TRAINING_DURATIONS=['15 min','20 min','30 min','40 min','45 min','50 min','1h','1h 15min','1h 30min','2h','2h 30min','3h','4h'];
const TRAINING_DAYS=[[1,'Segunda-feira'],[2,'Terça-feira'],[3,'Quarta-feira'],[4,'Quinta-feira'],[5,'Sexta-feira'],[6,'Sábado'],[0,'Domingo']];
let unstructuredHours=null;
function trainingOptions(values,current,empty='Não especificar') {
  return '<option value="">'+empty+'</option>'+[...new Set([...values,...(current&&!values.includes(current)?[current]:[])])].map(v=>'<option value="'+escapeHtml(v)+'"'+(v===current?' selected':'')+'>'+escapeHtml(v)+'</option>').join('');
}
function trainingScheduleDays(): any[]{return [...document.querySelectorAll('[data-training-day]')].map((row: any)=>({day:Number(row.dataset.trainingDay),enabled:row.querySelector('input')?.checked,...Object.fromEntries([...row.querySelectorAll('select')].map((el: any)=>[el.dataset.part,el.value]))}));}
function syncTrainingSchedule(){
  unstructuredHours=null;const days=trainingScheduleDays();let invalid=false;const text=[];
  for(const day of days){const row=document.querySelector('[data-training-day="'+day.day+'"]');if (!row) continue;row.classList.toggle('is-disabled',!day.enabled);const dt = row.querySelector('.pazo-day-times') as any; if (dt) dt.hidden=!day.enabled;
    for(const select of row.querySelectorAll('select'))(select as any).disabled=!day.enabled;
    if(day.enabled){const start=day.startHour+':'+day.startMinute,end=day.endHour+':'+day.endMinute;if(start>=end)invalid=true;text.push(TRAINING_DAYS.find(d=>d[0]===day.day)[1]+': '+start+' às '+end);}}
  const cfgHours = document.getElementById('cfgHours') as HTMLInputElement | null;
  if (cfgHours) cfgHours.value=invalid?'':text.join(' | ');
  const schedErr = document.getElementById('trainingScheduleError');
  if (schedErr) schedErr.textContent=invalid?'O horário final deve ser maior que o inicial em todos os dias marcados.':!text.length?'Marque pelo menos um dia de atendimento.':'';
  updateTrainingValidationHighlights();window.pazoUI?.refresh();
}
function renderTrainingSchedule(config){
  const schedEl = document.getElementById('trainingSchedule');
  if (!schedEl) return;
  const hours=Array.from({length:24},(_,i)=>String(i).padStart(2,'0')),minutes=['00','10','20','30','40','50'];
  const stored=Array.isArray(config.schedule_days)?config.schedule_days:null;
  const hasStandardHours = /^Segunda a Sexta, das 08:00 às 18:00$/i.test(config.hours || '');
  schedEl.innerHTML=TRAINING_DAYS.map(([day,label])=>{
    const value=stored?.find(d=>d.day===day)||{enabled:hasStandardHours&&Number(day)>0&&Number(day)<6,startHour:'08',startMinute:'00',endHour:'18',endMinute:'00'};
    const fields=['startHour','startMinute','endHour','endMinute'].map((part,i)=>'<label><span class="pazo-sr-only">'+label+' '+part+'</span><select data-part="'+part+'" aria-label="'+label+' '+part+'" onchange="syncTrainingSchedule()">'+(part.endsWith('Hour')?hours:minutes).map(v=>'<option value="'+v+'"'+(v===value[part]?' selected':'')+'>'+v+'</option>').join('')+'</select></label>');
    return '<div class="pazo-training-day" data-training-day="'+day+'"><label class="pazo-day-label"><input type="checkbox" onchange="syncTrainingSchedule()" '+(value.enabled?'checked':'')+'> '+label+'</label><div class="pazo-day-times"><span>Das</span>'+fields[0]+':'+fields[1]+'<span>às</span>'+fields[2]+':'+fields[3]+'</div></div>';
  }).join('');
  for(const row of document.querySelectorAll('[data-training-day]')){
    const d=stored?.find(d=>d.day===Number(row.dataset.trainingDay));
    for(const select of row.querySelectorAll('select'))select.value=d?.[select.dataset.part]||(select.dataset.part==='startHour'?'08':select.dataset.part==='endHour'?'18':'00');
  }
  syncTrainingSchedule();
  if(!stored&&config.hours&&!hasStandardHours){
    unstructuredHours=config.hours;
    const cfgH = document.getElementById('cfgHours') as HTMLInputElement | null;
    if (cfgH) cfgH.value=config.hours;
    const errEl = document.getElementById('trainingScheduleError');
    if (errEl) errEl.textContent='Texto anterior preservado: '+config.hours+'. Revise os dias abaixo para substituir pelos horários estruturados.';
  }
}
function renderTrainingChecks(container,options,current,target){
  const box = document.getElementById(container);
  if (!box) return;
  const saved=(current||'').split(' | ');const known=options.filter(v=>saved.includes(v));
  const extra=saved.filter(v=>v&&!options.includes(v));
  box.innerHTML=[...options,...extra].map(v=>'<label class="pazo-quick-choice"><input type="checkbox" value="'+escapeHtml(v)+'" '+(known.includes(v)||extra.includes(v)?'checked':'')+'> '+escapeHtml(v)+'</label>').join('');
  box.onchange=()=>{
    const targetEl = document.getElementById(target) as HTMLInputElement | null;
    if (targetEl) targetEl.value=[...box.querySelectorAll('input')].filter(e=>e.checked).map(e=>e.value).join(' | ');
  };
}
function loadStructuredTraining(config){
  const el = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
  const parkEl = el('cfgParking'); if (parkEl) parkEl.value=config.parking||'';
  const delayEl = el('cfgDelayTolerance');
  if (delayEl) {
    delayEl.innerHTML=trainingOptions(['Tolerância de 10 minutos','Tolerância de 15 minutos','Tolerância de 20 minutos','Tolerância de 30 minutos','Sem tolerância para atrasos (sujeito a reagendamento)'],config.delay_tolerance||'');
    delayEl.value=config.delay_tolerance||'';
  }
  renderTrainingSchedule(config);
  const councilEl = document.getElementById('trainingCouncil');
  if (councilEl) {
    const cro=config.doctor_cro||'',match=cro.match(/^(CRO|CRM|CRBM|COREN|COFFITO)-([A-Z]{2})\s+(.+)$/);
    councilEl.innerHTML='<div class="pazo-council-fields"><label>Conselho<select id="trainingCouncilType">'+trainingOptions(['CRO','CRM','CRBM','COREN','COFFITO'],match?.[1]||'','Não informar')+'</select></label><label>UF<select id="trainingCouncilState">'+trainingOptions('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '),match?.[2]||'SP')+'</select></label><label>Número<input id="trainingCouncilNumber" maxlength="30" value="'+escapeHtml(match?.[3]||'')+'"></label></div><p id="unstructuredCouncil" class="pazo-field-hint"></p>';
    document.getElementById('trainingCouncilType').value=match?.[1]||'';
    document.getElementById('trainingCouncilState').value=match?.[2]||'SP';
    const cfgDocCro = document.getElementById('cfgDoctorCro') as HTMLInputElement | null;
    if (cfgDocCro) cfgDocCro.value=cro;
    if(cro&&!match)document.getElementById('unstructuredCouncil').textContent='Registro anterior preservado: '+cro;
    const syncCouncil=()=>{const type=(document.getElementById('trainingCouncilType') as any).value,uf=(document.getElementById('trainingCouncilState') as any).value,num=(document.getElementById('trainingCouncilNumber') as any).value.trim();if (cfgDocCro) cfgDocCro.value=type&&uf&&num?type+'-'+uf+' '+num:'';document.getElementById('unstructuredCouncil').textContent='';(document.getElementById('trainingCouncilState') as any).disabled=!type;(document.getElementById('trainingCouncilNumber') as any).disabled=!type;(document.getElementById('trainingCouncilState') as any).parentElement.hidden=!type;(document.getElementById('trainingCouncilNumber') as any).parentElement.hidden=!type;window.pazoUI?.refresh();};
    councilEl.oninput=syncCouncil;councilEl.onchange=syncCouncil;
    document.getElementById('trainingCouncilState').parentElement.hidden=!match;document.getElementById('trainingCouncilNumber').parentElement.hidden=!match;
    document.getElementById('trainingCouncilState').disabled=!match;document.getElementById('trainingCouncilNumber').disabled=!match;
  }
  const insuranceEl = document.getElementById('trainingInsurance');
  if (insuranceEl) {
    const insuranceOptions=['Atendimento exclusivamente particular','Particular com emissão de recibo/nota para reembolso','Atendemos planos e convênios'];
    const insurance=config.insurance||'',mode=insuranceOptions.find(v=>insurance.startsWith(v))||insurance;
    insuranceEl.innerHTML='<label>Modalidade<select id="trainingInsuranceMode">'+trainingOptions(insuranceOptions,mode)+'</select></label><label id="trainingInsuranceNamesLabel">Nomes dos convênios<input id="trainingInsuranceNames" maxlength="500" value="'+escapeHtml(insurance.startsWith(insuranceOptions[2]+': ')?insurance.slice(insuranceOptions[2].length+2):'')+'"></label>';
    document.getElementById('trainingInsuranceMode').value=mode;
    const syncInsurance=()=>{const mode=(document.getElementById('trainingInsuranceMode') as any).value;(document.getElementById('trainingInsuranceNamesLabel') as any).hidden=mode!==insuranceOptions[2];const cfgIns: any = document.getElementById('cfgInsurance');if(cfgIns)cfgIns.value=mode+(mode===insuranceOptions[2]&&(document.getElementById('trainingInsuranceNames') as any).value.trim()?': '+(document.getElementById('trainingInsuranceNames') as any).value.trim():'');};insuranceEl.onchange=syncInsurance;insuranceEl.oninput=syncInsurance;syncInsurance();
  }
  if (document.getElementById('trainingParking')) {
    renderTrainingChecks('trainingParking',['Estacionamento próprio gratuito','Estacionamento conveniado','Serviço de Valet / Manobrista','Fácil estacionamento no local','Próximo a metrô / transporte público','Acessibilidade para mobilidade reduzida'],config.parking,'cfgParking');
  }
  window.pazoUI?.refresh();
}


Object.assign(window, {
  getMissingListFromConfig, isCrucialTrainingComplete, goToTrainingAndHighlightMissing,
  updateTrainingValidationHighlights, updateCrucialTrainingLockUI,
  setBusinessWorkspaceMeta, syncBusinessSettingsFlow,
  loadClinicConfig, saveBusinessConfig, trainingScheduleDays, syncTrainingSchedule,
  renderTrainingSchedule, loadStructuredTraining,
});
