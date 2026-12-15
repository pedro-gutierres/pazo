import { saveWithImpact } from './attendance-confirmation';
import type {
  AttendanceSelection,
  AttendanceSelectionInput,
  AttendanceSelectionResponse,
} from '../../attendance/profiles/attendance-selection-contract';
import { catalogApi } from '../catalog/catalog-api';
import { apiJson } from '../core/fetch';
import { showToast } from '../core/feedback';
import { registerPendingEdit } from '../core/pending-edits';
import { activeAttendanceContext, currentAccess } from '../core/state';
import { loadOnboarding, refreshAttendanceControls } from '../onboarding/onboarding-page';
import { refreshAttendanceSimulation } from '../simulation/simulation-hooks';
import { ruleWorkspace } from '../rules/rules-api';
import { loadAttendancePreferences } from './attendance-preferences';
import type { AttendanceOffersView } from './attendance-offers-form';

const endpoint = '/api/attendance/selection';
let loaded: {
  workspace: string;
  attendanceId: string;
  vertical: 'agenda' | 'store';
  view: AttendanceOffersView;
} | null = null;
let loadError: { workspace: string; message: string } | null = null;
let sequence = 0;

export function attendanceOffersVertical() {
  const vertical = currentAccess.value?.vertical;
  return vertical === 'agenda' || vertical === 'store' ? vertical : null;
}

export function attendanceOffersView() {
  return loaded?.workspace === ruleWorkspace() &&
    loaded.vertical === attendanceOffersVertical() &&
    loaded.attendanceId === activeAttendanceContext.value?.profileId
    ? loaded.view
    : null;
}

export function attendanceOffersError() {
  return loadError?.workspace === ruleWorkspace() ? loadError.message : '';
}

function syncSimulationSelection(attendanceId: string, selection: AttendanceSelection) {
  const context = activeAttendanceContext.value;
  if (context?.workspace !== ruleWorkspace() || context.profileId !== attendanceId) return;
  const selected = selection.vertical === 'agenda' ? selection.service_ids : selection.products;
  activeAttendanceContext.value = {
    ...context,
    selectionRevision: selection.updated_at,
    ready:
      selected.length > 0 &&
      selected.every((item) => {
        const id = typeof item === 'string' ? item : item.id;
        return loaded?.view.offers.some((offer) => offer.id === id);
      }),
  };
  refreshAttendanceSimulation();
}

function fetchSelection(
  workspace: string,
  attendanceId = 'default',
  selection?: AttendanceSelectionInput,
) {
  const url =
    !selection && attendanceId && attendanceId !== 'default'
      ? `${endpoint}?attendanceId=${encodeURIComponent(attendanceId)}`
      : endpoint;
  return apiJson<AttendanceSelectionResponse>(
    url,
    {
      headers: { 'X-Workspace-Slug': workspace, 'content-type': 'application/json' },
      ...(selection ? { method: 'PUT', body: JSON.stringify({ ...selection, attendanceId }) } : {}),
    },
    'Não consegui acessar as ofertas. Tente novamente.',
  );
}

export async function loadAttendanceOffers(
  attendanceId = activeAttendanceContext.value?.profileId ?? 'default',
) {
  const vertical = attendanceOffersVertical();
  if (!vertical) {
    if (currentAccess.value?.vertical === 'orders' || currentAccess.value?.vertical === 'quotes') {
      await loadAttendancePreferences();
    }
    return;
  }
  const workspace = ruleWorkspace();
  const revision = ++sequence;
  const current = () =>
    sequence === revision &&
    ruleWorkspace() === workspace &&
    attendanceOffersVertical() === vertical;
  if (attendanceOffersView()?.dirty || attendanceOffersView()?.saving) return;
  loaded = null;
  loadError = null;
  refreshAttendanceControls();
  try {
    const [{ selection }, { items }] = await Promise.all([
      fetchSelection(workspace, attendanceId),
      catalogApi.list(workspace),
    ]);
    if (!current()) return;
    if (selection && selection.vertical !== vertical) throw new Error('Seleção incompatível.');
    const matchesVertical = (item: (typeof items)[number]) =>
      vertical === 'agenda'
        ? !item.kind || item.kind === 'service'
        : item.kind === 'physical' || item.kind === 'digital';
    const matching = items.filter(matchesVertical);
    const active = matching.filter((item) => item.checked !== false);
    const eligible = active.filter((item) => item.eligible);
    const incomplete = active.filter((item) => !item.eligible);
    const disabledCount = matching.length - active.length;
    const common = { updated_at: null, allow_catalog_actions: false };
    loaded = {
      workspace,
      attendanceId,
      vertical,
      view: {
        selection:
          selection ??
          (vertical === 'agenda'
            ? { ...common, vertical, service_ids: [] }
            : { ...common, vertical, products: [] }),
        offers: eligible,
        incompleteOffers: incomplete,
        disabledOffersCount: disabledCount,
        allOffers: matching,
        error: '',
        saving: false,
        dirty: false,
      },
    };
    syncSimulationSelection(attendanceId, loaded.view.selection);
  } catch {
    if (current())
      loadError = {
        workspace,
        message: 'Não consegui carregar as ofertas. Reabra a página para tentar novamente.',
      };
  }
  if (current()) {
    refreshAttendanceControls();
    if (loaded?.workspace === workspace && loaded.view.selection.updated_at)
      await loadAttendancePreferences();
  }
}

export function changeAttendanceOffers(selection: AttendanceSelection) {
  const view = attendanceOffersView();
  if (!view) return;
  Object.assign(view, { selection, dirty: true, error: '' });
  refreshAttendanceControls();
}

export async function saveAttendanceOffers(): Promise<boolean> {
  const view = attendanceOffersView();
  if (!view || view.saving || !view.dirty) return false;
  const { workspace, attendanceId } = loaded!;
  view.saving = true;
  refreshAttendanceControls();
  try {
    const draft = view.selection;
    const result = await saveWithImpact(
      () => attendanceOffersView() === view && view.selection === draft,
      (impactId) => fetchSelection(workspace, attendanceId, { ...draft, impactId }),
    );
    const selection = result?.selection;
    if (attendanceOffersView() !== view || !selection) return false;
    Object.assign(view, {
      selection,
      dirty: false,
      error: '',
    });
    syncSimulationSelection(attendanceId, selection);
    await loadOnboarding();
    if (attendanceOffersView() === view) await loadAttendancePreferences();
    if (attendanceOffersView() === view)
      showToast('Ofertas prontas. Revise os canais para ligar a IA.', 'emerald');
    return true;
  } catch (error) {
    if (attendanceOffersView() === view)
      view.error = error instanceof Error ? error.message : 'Não consegui salvar as ofertas.';
    return false;
  } finally {
    view.saving = false;
    if (attendanceOffersView() === view) refreshAttendanceControls();
  }
}

registerPendingEdit({
  id: 'attendance-offers',
  screenKey: 'atendimento',
  sectionLabel: 'Ofertas do atendimento',
  workspaceSlug: ruleWorkspace(),
  guardTabChange: true,
  isDirty: () => Boolean(attendanceOffersView()?.dirty),
  isSaving: () => Boolean(attendanceOffersView()?.saving),
  save: () => saveAttendanceOffers(),
  discard: () => {
    const view = attendanceOffersView();
    if (!view) return;
    view.dirty = false;
    view.error = '';
    void loadAttendanceOffers();
  },
});
