import { qualificationSteps } from '../../rules/contract';
import { isSoloWorkspace } from '../core/workspace-permissions';
import { workspaceTeamStructure } from '../core/state';
import { selectNavigationTab } from '../core/router';
import { refresh as refreshControls } from '../ui/ui';
import type { AttendanceObjective } from '../../rules/contract';
import { formatOfferPrice } from '../../catalog/catalog-contract';
import { catalogApi } from '../catalog/catalog-api';
import { ruleWorkspace } from './rules-api';
import { syncSelects } from '../components';
import { type Parts, dirtyRef, digitsOnly, existing, objective, workspace } from './rules-page';
import { syncBehaviorVisibility } from './behavior-form';
import { readDetails, renderDetails } from './details-form';
import { editorRefs, setConfigState, setIdentityState } from './editor-view';
import { refreshKnowledgePanel } from './knowledge-panel';
import { registerPlaybook, setPlaybookTargets } from './playbook';
import type {
  CatalogChoice,
  ConfigActions,
  ConfigState,
  MeetingView,
  ServiceCondition,
  TeamCopy,
} from './rule-config-fields';

/** Condição dos serviços e se ela deve ser deduzida dos serviços salvos. */
export const catalogFieldsState = {
  serviceCondition: 'paid' as ServiceCondition,
  inferServiceCondition: false,
  hasOnlyFreeServices: false,
};

const emptyMeeting = (): MeetingView => ({
  loading: false,
  loaded: false,
  hint: '',
  services: [],
  serviceId: '',
  professionals: [],
  closers: [],
  solo: false,
});

let state: ConfigState = {
  teamCopy: 'neutral',
  condition: 'paid',
  catalog: { status: 'loading', message: '', choices: [], canCreate: false },
  guidance: {},
  checked: [],
  order: [],
  mode: '',
  optionalPhone: false,
  meeting: emptyMeeting(),
  soloWorkspace: false,
};
/** Muda a cada novo desenho completo, para recriar os campos do zero. */
let version = 0;
let configVisible = false;
let editing = false;
let serviceIds = new Map<string, number[]>();
let pricingById = new Map<string, string>();
let allProfessionals: { id: number; name: string }[] = [];

export function catalogObjective(key?: AttendanceObjective) {
  return key === 'booking' || key === 'sales';
}

export function catalogOrder() {
  return state.order;
}

export function hasMeetingServiceField() {
  return Boolean(editorRefs.config.serviceSelect?.isConnected);
}

export function hasCatalogPicker() {
  return Boolean(editorRefs.config.catalogPicker?.isConnected);
}

export function hasCheckedCatalogChoice() {
  for (const input of editorRefs.config.choiceInputs.values()) {
    if (input.isConnected && input.checked) return true;
  }
  return false;
}

export function focusCatalogPicker() {
  editorRefs.config.catalogPicker?.focus();
}

export function getConfigKnowledgeSnapshot() {
  const choiceById = new Map(state.catalog.choices.map((item) => [item.id, item]));
  const serviceEl = editorRefs.config.serviceSelect;
  const selectedServiceText = serviceEl?.selectedOptions?.[0]?.textContent?.trim() ?? '';
  return {
    mode: editorRefs.config.attendanceMode?.value ?? state.mode,
    selectedServiceText,
    whatsappPhone: editorRefs.config.whatsappPhone?.value.trim() ?? '',
    schedulingPolicy: editorRefs.config.schedulingPolicy?.value ?? '',
    escalationRule: editorRefs.config.escalationRule?.value.trim() ?? '',
    choiceById,
    guidanceFor: (id: string) =>
      editorRefs.config.guidanceInputs.get(id)?.value.trim() ?? (state.guidance[id] ?? '').trim(),
  };
}

export function selectedMeetingClosers() {
  if (state.meeting.solo) return state.meeting.professionals.map((pro) => pro.id);
  const selected: number[] = [];
  for (const [id, input] of editorRefs.config.closerInputs) {
    if (input.isConnected && input.checked) selected.push(id);
  }
  return selected;
}

function teamCopy(): TeamCopy {
  const raw = workspaceTeamStructure() ?? (state.meeting.solo ? 'solo' : null);
  return raw === 'solo' ? 'solo' : raw === 'team' ? 'team' : 'neutral';
}

function drawIdentity() {
  setIdentityState(objective, editing);
}

export function setIdentity(nextEditing: boolean) {
  editing = nextEditing;
  drawIdentity();
}

function draw() {
  state = {
    ...state,
    objective,
    teamCopy: teamCopy(),
    soloWorkspace: isSoloWorkspace() === true,
  };
  setConfigState(state, version, configVisible);
}

function update(next: Partial<ConfigState>) {
  state = { ...state, ...next };
  draw();
}

function meeting(next: Partial<MeetingView>) {
  update({ meeting: { ...state.meeting, ...next } });
}

/** Sincroniza comportamento, assuntos das dúvidas e resumo com os itens marcados. */
function syncCatalogChoices() {
  const service = objective === 'booking';
  const checked = state.checked;
  catalogFieldsState.hasOnlyFreeServices =
    service &&
    ((checked.length > 0 && checked.every((id) => pricingById.get(id) === 'free')) ||
      (checked.length === 0 && catalogFieldsState.serviceCondition === 'free'));
  syncBehaviorVisibility();
  const names = new Map(state.catalog.choices.map((item) => [item.id, item.name]));
  setPlaybookTargets(checked.map((id) => ({ id, name: names.get(id) ?? id })));
  refreshKnowledgePanel();
}

function closersFor(serviceId: string, selected: number[] | null) {
  const allowed = serviceIds.get(serviceId);
  const professionals = allProfessionals.filter((pro) => !allowed || allowed.includes(pro.id));
  const closers =
    state.meeting.solo || selected === null
      ? professionals.map((pro) => pro.id)
      : selected.filter((id) => professionals.some((pro) => pro.id === id));
  return { professionals, closers };
}

function meetingHint(serviceId: string, professionals: unknown[]) {
  if (!state.meeting.services.length) return 'A reunião precisa de um serviço cadastrado.';
  if (serviceId && !professionals.length)
    return state.meeting.solo
      ? 'Configure seus horários em Configurações para agendar reuniões.'
      : 'Vincule ao serviço, no catálogo, pelo menos um profissional que faça a reunião.';
  return '';
}

export const configActions: ConfigActions = {
  onCondition: (condition: ServiceCondition) => {
    const draft = readDetails();
    catalogFieldsState.serviceCondition = condition;
    catalogFieldsState.inferServiceCondition = false;
    renderDetails(draft);
    editorRefs.config.servicePricing?.focus();
  },
  onChoice: (id: string, checked: boolean) => {
    const order = checked
      ? state.order.includes(id)
        ? state.order
        : [...state.order, id]
      : state.order.filter((item) => item !== id);
    const ids = checked
      ? [...new Set([...state.checked, id])]
      : state.checked.filter((item) => item !== id);
    captureGuidance();
    update({ order, checked: ids });
    syncCatalogChoices();
  },
  onMove: (id: string, delta: -1 | 1) => {
    const order = [...state.order];
    const index = order.indexOf(id);
    const target = index + delta;
    const current = order[index];
    const swapped = order[target];
    if (current === undefined || swapped === undefined) return;
    order[index] = swapped;
    order[target] = current;
    dirtyRef.value = true;
    captureGuidance();
    update({ order });
  },
  onCreateItem: () => {
    const service = objective === 'booking';
    selectNavigationTab(service ? 'catalogo/servicos' : 'catalogo/produtos', {
      createCatalogItem: true,
      returnToRule: true,
      servicePricing:
        service && catalogFieldsState.serviceCondition !== 'both'
          ? catalogFieldsState.serviceCondition
          : undefined,
    });
  },
  onMode: (mode: string) => {
    update({ mode });
    if (mode === 'local_agenda_with_room_link' && !state.meeting.loaded && !state.meeting.loading)
      void refreshMeetingOptions(state.meeting.serviceId, pendingClosers);
    refreshControls();
  },
  onDigits: digitsOnly,
  onService: (serviceId: string) => {
    meeting({ serviceId, ...closersFor(serviceId, selectedMeetingClosers()) });
    meeting({ hint: meetingHint(serviceId, state.meeting.professionals) });
  },
  onClosers: () => meeting({ closers: selectedMeetingClosers() }),
  onRefreshMeeting: () => void refreshMeetingOptions(),
};

let pendingClosers: number[] | null = null;

function captureGuidance() {
  const guidance = { ...state.guidance };
  for (const [id, field] of editorRefs.config.guidanceInputs) {
    if (field.isConnected) guidance[id] = field.value;
  }
  state = { ...state, guidance };
}

/** Recria os campos da configuração para o objetivo atual, com os valores salvos. */
export function startConfig(saved: Parts) {
  version += 1;
  configVisible = true;
  editorRefs.config.choiceInputs.clear();
  editorRefs.config.guidanceInputs.clear();
  editorRefs.config.closerInputs.clear();
  const mode = typeof saved.attendance_mode === 'string' ? saved.attendance_mode : '';
  pendingClosers = Array.isArray(saved.professional_ids)
    ? (saved.professional_ids as number[])
    : null;
  const configuredQualification = qualificationSteps(existing);
  const optionalPhone =
    configuredQualification?.attendance_mode === 'chat' && !configuredQualification.whatsapp_phone;
  if (objective === 'qualification')
    registerPlaybook({
      key: 'qualification_questions',
      title: 'Perguntas de qualificação',
      action: 'Adicionar pergunta',
      required: true,
    });
  if (objective === 'support')
    registerPlaybook({
      key: 'faq_items',
      title: 'Perguntas frequentes',
      action: 'Adicionar pergunta',
      required: true,
    });
  state = {
    ...state,
    condition: catalogFieldsState.serviceCondition,
    catalog: { status: 'loading', message: '', choices: [], canCreate: false },
    guidance: {},
    checked: [],
    order: [],
    mode,
    optionalPhone,
    meeting: {
      ...emptyMeeting(),
      serviceId: typeof saved.service_id === 'string' ? saved.service_id : '',
    },
  };
  drawIdentity();
  draw();
}

/** Depois de preencher os valores salvos, ajusta o que depende deles e busca os dados. */
export function finishConfig(saved: Parts) {
  const policy = editorRefs.config.schedulingPolicy;
  if (
    policy &&
    saved.attendance_mode === 'local_agenda_with_room_link' &&
    saved.scheduling_policy === undefined
  )
    policy.value = 'customer_preference';
  if (policy && editorRefs.fieldsContainer) syncSelects(editorRefs.fieldsContainer);
  if (state.mode === 'local_agenda_with_room_link')
    void refreshMeetingOptions(state.meeting.serviceId, pendingClosers);
  if (catalogObjective(objective)) void renderCatalogChoices(saved);
}

/** Limpa a configuração enquanto a pessoa ainda escolhe o objetivo. */
export function clearConfig() {
  version += 1;
  configVisible = false;
  editorRefs.config.choiceInputs.clear();
  editorRefs.config.guidanceInputs.clear();
  editorRefs.config.closerInputs.clear();
  setConfigState(state, version, false);
  drawIdentity();
}

export function readCatalogChoice(): Parts {
  const checked = new Set<string>();
  for (const [id, input] of editorRefs.config.choiceInputs) {
    if (input.isConnected && input.checked) checked.add(id);
  }
  const ordered = state.order.filter((id) => checked.has(id));
  for (const id of checked) if (!ordered.includes(id)) ordered.push(id);
  if (objective === 'booking') return { service_ids: ordered };
  return {
    products: ordered.map((id) => ({
      id,
      guidance: editorRefs.config.guidanceInputs.get(id)?.value.trim() || undefined,
    })),
  };
}

export async function renderCatalogChoices(saved: Parts) {
  if (!catalogObjective(objective)) return;
  const service = objective === 'booking';
  const selected = new Map<string, string>(
    service
      ? ((saved.service_ids as string[]) ?? []).map((id) => [id, ''])
      : ((saved.products as { id: string; guidance?: string }[]) ?? []).map((item) => [
          item.id,
          item.guidance ?? '',
        ]),
  );
  const activeWorkspace = workspace;
  const activeVersion = version;
  update({ catalog: { status: 'loading', message: '', choices: [], canCreate: false } });
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (activeVersion !== version || activeWorkspace !== ruleWorkspace()) return;
    if (service && catalogFieldsState.inferServiceCondition) {
      catalogFieldsState.inferServiceCondition = false;
      const savedPricings = new Set(
        Array.from(selected.keys())
          .map((id) => data.items.find((item) => item.id === id)?.pricing)
          .filter(
            (pricing): pricing is 'paid' | 'free' => pricing === 'paid' || pricing === 'free',
          ),
      );
      catalogFieldsState.serviceCondition =
        savedPricings.size > 1 ? 'both' : savedPricings.has('free') ? 'free' : 'paid';
    }
    const condition = catalogFieldsState.serviceCondition;
    const both = service && condition === 'both';
    const matches = data.items.filter(
      (item) =>
        item.eligible &&
        (service
          ? item.kind === 'service' && (both || item.pricing === condition)
          : item.kind === 'physical' || item.kind === 'digital'),
    );
    const choices: CatalogChoice[] = matches.map((item) => ({
      id: item.id,
      name: item.name,
      details: [
        service ? item.duration : item.kind === 'physical' ? 'Físico' : 'Digital',
        both ? (item.pricing === 'free' ? 'Gratuito' : 'Pago') : '',
        formatOfferPrice(item),
      ]
        .filter(Boolean)
        .join(' · '),
    }));
    for (const id of selected.keys()) {
      if (choices.some((item) => item.id === id)) continue;
      const entry = data.items.find((item) => item.id === id);
      if (!service || !entry?.eligible)
        choices.push({
          id,
          name: entry?.name ?? 'Item removido',
          details: 'Indisponível. Desmarque para salvar.',
        });
    }
    pricingById = new Map(matches.map((item) => [item.id, item.pricing ?? '']));
    const visible = new Set(choices.map((item) => item.id));
    const checked = Array.from(selected.keys()).filter((id) => visible.has(id));
    update({
      condition,
      catalog: { status: 'ready', message: '', choices, canCreate: !matches.length },
      guidance: Object.fromEntries(selected),
      checked,
      order: checked,
    });
    syncCatalogChoices();
  } catch (error) {
    if (activeVersion === version && activeWorkspace === ruleWorkspace())
      update({
        catalog: {
          status: 'error',
          message: error instanceof Error ? error.message : 'Não foi possível carregar o catálogo.',
          choices: [],
          canCreate: false,
        },
      });
  }
}

/** Busca serviços e closers para a reunião; sem argumentos, mantém o que está marcado. */
export async function refreshMeetingOptions(
  initialService?: string,
  initialClosers?: number[] | null,
) {
  if (!hasMeetingServiceField()) return;
  const activeWorkspace = workspace;
  const activeVersion = version;
  const selectedService = initialService ?? state.meeting.serviceId;
  const preferred = initialClosers === undefined ? selectedMeetingClosers() : initialClosers;
  meeting({
    loading: true,
    hint:
      state.meeting.solo || isSoloWorkspace() === true
        ? 'Carregando serviços…'
        : 'Carregando serviços e profissionais…',
  });
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (ruleWorkspace() !== activeWorkspace || activeVersion !== version) return;
    const choices = data.items.filter((item) => item.kind === 'service' && item.eligible);
    serviceIds = new Map(choices.map((item) => [item.id, item.professional_ids]));
    allProfessionals = data.professionals.map((pro) => ({ id: pro.id, name: pro.name }));
    const services = choices.map((item) => ({
      id: item.id,
      label: item.name + ' · ' + item.duration,
    }));
    const serviceId = services.some((item) => item.id === selectedService) ? selectedService : '';
    state = {
      ...state,
      meeting: {
        ...state.meeting,
        solo: data.team_structure === 'solo',
        services,
        loaded: true,
        loading: false,
      },
    };
    const { professionals, closers } = closersFor(serviceId, preferred);
    meeting({ serviceId, professionals, closers, hint: meetingHint(serviceId, professionals) });
    refreshControls();
  } catch (error) {
    if (ruleWorkspace() === activeWorkspace && activeVersion === version)
      meeting({
        loading: false,
        hint: error instanceof Error ? error.message : 'Não foi possível carregar serviços.',
      });
  }
}
