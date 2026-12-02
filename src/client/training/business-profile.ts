import type { BotConfig } from '../../shared/types';
import { dashboardState } from '../state';

export const businessWorkspaceMeta: {
  health?: boolean;
  activeProfessionalsCount: number;
  modules?: Record<string, boolean>;
  workspaceLoaded: boolean;
} = {
  activeProfessionalsCount: 0,
  workspaceLoaded: false,
};

export function radioValue(name: string): string {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return String(checked?.value || '');
}

function setRadioValue(name: string, value: string | null) {
  for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
    input.checked = value !== null && input.value === value;
  }
}

export function soloTransitionBlockerMessage(): string {
  if (businessWorkspaceMeta.activeProfessionalsCount > 1) {
    return 'Este negócio possui mais de 1 profissional ativo na Agenda. Desative os profissionais extras em Agenda → Profissionais antes de mudar para "Trabalho sozinho".';
  }
  return '';
}

export function hasExistingBusinessProfile(cfg: BotConfig | null | undefined): boolean {
  if (!cfg) return businessWorkspaceMeta.health === true;
  return Boolean(
    cfg.team_structure ||
      cfg.solo_identity_mode ||
      cfg.service_mode ||
      typeof cfg.has_physical_address === 'boolean' ||
      cfg.hours_mode ||
      cfg.solo_profile_name?.trim() ||
      cfg.hours?.trim() ||
      (Array.isArray(cfg.schedule_days) && cfg.schedule_days.some((d) => d?.enabled)) ||
      cfg.address?.trim() ||
      cfg.parking?.trim() ||
      cfg.online_service_details?.trim() ||
      cfg.doctor_name?.trim() ||
      cfg.doctor_cro?.trim() ||
      cfg.insurance?.trim() ||
      cfg.clinical_rules?.trim() ||
      businessWorkspaceMeta.health === true,
  );
}

export function hydrateBusinessProfileChoices(cfg: BotConfig | null | undefined) {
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
    ? businessWorkspaceMeta.health
      ? 'yes'
      : 'no'
    : currentAccess?.modules?.health
      ? 'yes'
      : cfg?.doctor_name || cfg?.doctor_cro || cfg?.clinical_rules
        ? 'yes'
        : 'no';
  const teamVal = cfg?.team_structure || 'team';
  const serviceVal = cfg?.service_mode || 'in_person';
  const physicalVal =
    typeof cfg?.has_physical_address === 'boolean'
      ? cfg.has_physical_address
        ? 'yes'
        : 'no'
      : cfg?.address?.trim() || cfg?.parking?.trim() || serviceVal !== 'online'
        ? 'yes'
        : 'no';
  const hoursVal = cfg?.hours_mode === 'always' ? 'always' : 'scheduled';
  const identityVal =
    cfg?.solo_identity_mode ||
    (cfg?.business_name?.trim() &&
    cfg?.solo_profile_name?.trim() &&
    cfg.business_name.trim() !== cfg.solo_profile_name.trim()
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

export function setBusinessWorkspaceMeta(meta: {
  health?: boolean;
  activeProfessionalsCount?: number;
  modules?: Record<string, boolean>;
}) {
  businessWorkspaceMeta.health = meta.health === true;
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

export function syncBusinessSettingsFlow() {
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
  if (healthQ)
    healthQ.textContent = isSolo
      ? 'Você faz parte do nicho de saúde?'
      : 'O negócio faz parte do nicho de saúde?';
  if (healthYes)
    healthYes.textContent = isSolo
      ? 'Sim, faço parte da área de saúde'
      : 'Sim, faz parte da área de saúde';
  if (serviceQ)
    serviceQ.textContent = isSolo
      ? 'Como você atende seus clientes?'
      : 'Como o negócio atende os clientes?';
  if (physicalQ)
    physicalQ.textContent = isSolo
      ? 'Você possui endereço físico?'
      : 'O negócio possui endereço físico?';
  if (physicalYes)
    physicalYes.textContent = isSolo
      ? 'Sim, possuo endereço físico'
      : 'Sim, possui endereço físico';
  if (physicalNo)
    physicalNo.textContent = isSolo ? 'Não possuo endereço físico' : 'Não possui endereço físico';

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
  setVisible(
    document.getElementById('wsHoursAlwaysWarning'),
    Boolean(isSolo && profileReadyForOp && hours === 'always'),
  );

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
      if (businessNameWrap.parentElement !== soloBrandNameSlot)
        soloBrandNameSlot.appendChild(businessNameWrap);
      if (lblBusinessNameField) lblBusinessNameField.textContent = 'Nome da marca / negócio *';
      setVisible(soloBrandNameSlot, true);
    } else {
      if (businessNameWrap.parentElement !== teamBusinessNameSlot)
        teamBusinessNameSlot.appendChild(businessNameWrap);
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
    lblCouncilField.textContent = isSolo
      ? 'Seu registro profissional (CRO / CRM)'
      : 'Registro profissional (CRO / CRM)';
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

  const breakEnabled =
    (document.getElementById('cfgSoloBreakEnabled') as HTMLInputElement | null)?.checked === true;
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
    healthSummary.textContent = isSolo
      ? 'Atendimento clínico e convênios'
      : 'Profissional responsável e saúde';
  }
  setVisible(document.getElementById('healthDoctorNameWrap'), !isSolo);

  // Card Localização e atendimento
  const showOperation =
    showLocation || showOnline || showDelay || Boolean(isTeam && profileReadyForOp);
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

  window.pazoUI?.refresh();
}
