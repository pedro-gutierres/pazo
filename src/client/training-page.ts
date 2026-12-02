import './activation-channel-form';
import { configApi } from './config-api';
import { dashboardState } from './state';
import {
  hasExistingBusinessProfile,
  hydrateBusinessProfileChoices,
  radioValue,
  soloTransitionBlockerMessage,
  businessWorkspaceMeta,
  syncBusinessSettingsFlow,
  setBusinessWorkspaceMeta,
} from './training/business-profile';
import { loadStructuredTraining } from './training/data-form';
import {
  updateCrucialTrainingLockUI,
  updateTrainingValidationHighlights,
  getMissingListFromConfig,
  isCrucialTrainingComplete,
  goToTrainingAndHighlightMissing,
} from './training/readiness';
import { getTrimmedValue, isChecked } from './dom';
import {
  trainingScheduleDays,
  unstructuredHours,
  syncTrainingSchedule,
  renderTrainingSchedule,
} from './training/schedule';

// 6. QUESTIONÁRIO DE CONFIGURAÇÃO & TREINAMENTO DA IA (CATÁLOGO DE SERVIÇOS UNIFICADO)
async function loadBusinessConfig() {
  try {
    const response = await configApi.business();
    if (!response.ok) throw new Error('Não foi possível carregar os dados do negócio.');
    const data = await response.json();
    dashboardState.currentConfig = data.config || {};
    for (const [id, value] of Object.entries({
      cfgBusinessName: dashboardState.currentConfig.business_name || '',
      cfgSoloName:
        dashboardState.currentConfig.solo_profile_name ||
        (dashboardState.currentConfig.solo_identity_mode === 'personal'
          ? dashboardState.currentConfig.business_name
          : '') ||
        dashboardState.currentConfig.doctor_name ||
        (hasExistingBusinessProfile(dashboardState.currentConfig)
          ? ''
          : dashboardState.currentConfig.business_name || ''),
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

    const soloBreakCheck = document.getElementById(
      'cfgSoloBreakEnabled',
    ) as HTMLInputElement | null;
    if (soloBreakCheck)
      soloBreakCheck.checked = dashboardState.currentConfig.solo_break_enabled === true;

    // Preenche campos
    if (dashboardState.currentConfig.business_name) {
      const topBadge = document.getElementById('topBusinessNameBadge');
      if (topBadge) topBadge.innerText = dashboardState.currentConfig.business_name;
    }
    const cfgHoursEl = document.getElementById('cfgHours') as HTMLInputElement | null;
    if (cfgHoursEl) cfgHoursEl.value = dashboardState.currentConfig.hours || '';
    if (document.getElementById('cfgHolidayService')) {
      (document.getElementById('cfgHolidayService') as HTMLInputElement).checked =
        !!dashboardState.currentConfig.holiday_service;
    }

    // Renderiza listas verticais detalhadas de procedimentos e atualiza destaques
    loadStructuredTraining(dashboardState.currentConfig);
    hydrateBusinessProfileChoices(dashboardState.currentConfig);
    updateCrucialTrainingLockUI();
    updateTrainingValidationHighlights();
  } catch (err) {
    console.error('Erro ao carregar configurações do negócio:', err);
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
  const soloName = getTrimmedValue('cfgSoloName');
  const commercialName = getTrimmedValue('cfgBusinessName');

  if (isSolo) {
    const blocker = soloTransitionBlockerMessage();
    if (blocker) {
      window.pazoUI.formError(form, blocker);
      return;
    }
    if (
      soloIdentityMode === 'brand' &&
      (commercialName.length < 2 || commercialName.length > 120)
    ) {
      window.pazoUI.formError(
        form,
        'Informe o nome da marca / negócio (entre 2 e 120 caracteres) no card Sobre você.',
      );
      return;
    }
    if (soloName.length < 2 || soloName.length > 120) {
      window.pazoUI.formError(
        form,
        'Informe o seu nome (entre 2 e 120 caracteres) no card Sobre você.',
      );
      return;
    }
  } else if (commercialName.length < 2 || commercialName.length > 120) {
    window.pazoUI.formError(
      form,
      'Informe o nome do negócio (entre 2 e 120 caracteres) no card Sobre o negócio.',
    );
    return;
  }

  const scheduleDays = trainingScheduleDays();
  if (isScheduled && !unstructuredHours) {
    const enabledDays = scheduleDays.filter((d) => d.enabled);
    if (isSolo && enabledDays.length === 0) {
      window.pazoUI.formError(form, 'Marque pelo menos um dia de atendimento nos seus horários.');
      return;
    }
    if (
      enabledDays.some((d) => d.startHour + ':' + d.startMinute >= d.endHour + ':' + d.endMinute)
    ) {
      return showToast('Revise os horários: o término deve ser depois do início.', 'amber');
    }
  }

  const soloBreakEnabled = isSolo && isScheduled && isChecked('cfgSoloBreakEnabled');
  const soloBreakStart = getTrimmedValue('cfgSoloBreakStart');
  const soloBreakEnd = getTrimmedValue('cfgSoloBreakEnd');
  if (soloBreakEnabled) {
    if (!soloBreakStart || !soloBreakEnd || soloBreakStart >= soloBreakEnd) {
      window.pazoUI.formError(
        form,
        'Informe um intervalo de almoço válido, com início anterior ao término.',
      );
      return;
    }
  }

  const btn = document.getElementById('btnSaveBusinessConfig');
  const btnText = document.getElementById('btnSaveBusinessConfigText');

  if (btnText) btnText.innerText = 'Salvando configurações...';
  if (btn) btn.disabled = true;

  const holidayService = isChecked('cfgHolidayService');
  const attendanceName = isSolo
    ? soloIdentityMode === 'brand'
      ? commercialName
      : soloName
    : commercialName;

  // Envia apenas os campos dos blocos ativos, preservando no banco dados de blocos atualmente ocultos.
  const businessPayload: Record<string, unknown> = {
    business_name: attendanceName,
    team_structure: teamStructure,
    service_mode: serviceMode,
    has_physical_address: hasPhysicalAddress,
    delay_tolerance: getTrimmedValue('cfgDelayTolerance') || null,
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
    businessPayload.doctor_name = isSolo ? soloName : getTrimmedValue('cfgDoctorName') || null;
    businessPayload.doctor_cro = getTrimmedValue('cfgDoctorCro') || null;
    businessPayload.insurance = getTrimmedValue('cfgInsurance') || null;
    businessPayload.clinical_rules = getTrimmedValue('cfgClinicalRules') || null;
  }

  if (hasPhysicalAddress) {
    businessPayload.address = getTrimmedValue('cfgAddress') || null;
    if (serviceMode === 'in_person' || serviceMode === 'hybrid') {
      businessPayload.parking = getTrimmedValue('cfgParking') || null;
    }
  }

  if (serviceMode === 'online' || serviceMode === 'hybrid') {
    businessPayload.online_service_details = getTrimmedValue('cfgOnlineServiceDetails') || null;
  }

  if (isScheduled) {
    if (!unstructuredHours) businessPayload.schedule_days = scheduleDays;
    businessPayload.hours = getTrimmedValue('cfgHours') || null;
    businessPayload.holiday_service = holidayService;
  }

  try {
    const res = await configApi.saveBusiness(businessPayload);
    const data = await res.json();

    if (data.success) {
      const baseModules = businessWorkspaceMeta.modules ||
        currentAccess?.modules || {
          agenda: true,
          tracking: true,
          crm: true,
          followup: false,
        };
      const modules = {
        ...baseModules,
        followup:
          currentAccess?.modules?.followup === true ||
          businessWorkspaceMeta.modules?.followup === true,
        health: isHealth,
      };
      try {
        const wsRes = await fetch('/api/workspace/settings', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(workspaceName ? { name: workspaceName } : {}),
            modules,
          }),
        });
        if (wsRes.ok) {
          businessWorkspaceMeta.health = isHealth;
          businessWorkspaceMeta.modules = modules;
          businessWorkspaceMeta.workspaceLoaded = true;
          if (isSolo) businessWorkspaceMeta.activeProfessionalsCount = 1;
          if (workspaceName) {
            const topBadge = document.getElementById('topBusinessNameBadge');
            if (topBadge) topBadge.innerText = workspaceName;
          }
          if (typeof window.loadSidebarWorkspaces === 'function') {
            await window.loadSidebarWorkspaces();
          }
        }
      } catch (_) {}

      dashboardState.currentConfig = data.config;
      await loadOnboarding();
      if (typeof window.loadSidebarWorkspaces === 'function') {
        await window.loadSidebarWorkspaces();
      }
      if (typeof window.loadProfessionals === 'function') {
        await window.loadProfessionals();
      }
      if (data.config.business_name) {
        const topBadge = document.getElementById('topBusinessNameBadge');
        if (topBadge) topBadge.innerText = data.config.business_name;
      }
      syncBusinessSettingsFlow();
      updateCrucialTrainingLockUI();
      updateTrainingValidationHighlights();

      showToast('Configurações salvas.', 'emerald');
    } else {
      window.pazoUI.formError(form, data.error || 'Não foi possível salvar as configurações.');
    }
  } catch (err) {
    window.pazoUI.formError(form, err.message || 'Não foi possível salvar as configurações.');
  } finally {
    if (btnText) btnText.innerText = 'Salvar configurações';
    if (btn) btn.disabled = false;
  }
}

const businessConfigFormEl = document.getElementById('businessConfigForm');
businessConfigFormEl?.addEventListener('submit', (event) => {
  event.preventDefault();
  void saveBusinessConfig();
});
businessConfigFormEl?.addEventListener('input', () => {
  updateTrainingValidationHighlights();
});
businessConfigFormEl?.addEventListener('change', (event) => {
  if (event.target instanceof Element && event.target.hasAttribute('data-business-flow-trigger')) {
    syncBusinessSettingsFlow();
  }
  updateTrainingValidationHighlights();
});

Object.assign(window, {
  getMissingListFromConfig,
  isCrucialTrainingComplete,
  goToTrainingAndHighlightMissing,
  updateTrainingValidationHighlights,
  updateCrucialTrainingLockUI,
  setBusinessWorkspaceMeta,
  syncBusinessSettingsFlow,
  loadBusinessConfig,
  saveBusinessConfig,
  trainingScheduleDays,
  syncTrainingSchedule,
  renderTrainingSchedule,
  loadStructuredTraining,
});
