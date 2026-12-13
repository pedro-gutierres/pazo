import { saveWithImpact } from './attendance-confirmation';
import type {
  AttendanceSelection,
  AttendanceSelectionInput,
  AttendanceSelectionResponse,
} from '../../attendance/attendance-selection-contract';
import { catalogApi } from '../catalog/catalog-api';
import { apiJson } from '../core/fetch';
import { showToast } from '../core/feedback';
import { registerPendingEdit } from '../core/pending-edits';
import { currentAccess } from '../core/state';
import { loadOnboarding, refreshAttendanceControls } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import { loadAttendancePreferences } from './attendance-preferences';
import type { AttendanceOffersView } from './attendance-offers-form';

const endpoint = '/api/attendance/selection';
let loaded: { workspace: string; vertical: 'agenda' | 'store'; view: AttendanceOffersView } | null =
  null;
let loadError: { workspace: string; message: string } | null = null;
let sequence = 0;

export function attendanceOffersVertical() {
  const vertical = currentAccess.value?.vertical;
  return vertical === 'agenda' || vertical === 'store' ? vertical : null;
}

export function attendanceOffersView() {
  return loaded?.workspace === ruleWorkspace() && loaded.vertical === attendanceOffersVertical()
    ? loaded.view
    : null;
}

export function attendanceOffersError() {
  return loadError?.workspace === ruleWorkspace() ? loadError.message : '';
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

let activeOffersAttendanceId = 'default';

export async function loadAttendanceOffers(attendanceId = activeOffersAttendanceId) {
  activeOffersAttendanceId = attendanceId || 'default';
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
  loadError = null;
  try {
    const [{ selection }, { items }] = await Promise.all([
      fetchSelection(workspace, activeOffersAttendanceId),
      catalogApi.list(workspace),
    ]);
    if (!current()) return;
    if (selection && selection.vertical !== vertical) return;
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
  const workspace = ruleWorkspace();
  view.saving = true;
  refreshAttendanceControls();
  try {
    const draft = view.selection;
    const result = await saveWithImpact(
      () => attendanceOffersView() === view && view.selection === draft,
      (impactId) => fetchSelection(workspace, activeOffersAttendanceId, { ...draft, impactId }),
    );
    const selection = result?.selection;
    if (attendanceOffersView() !== view || !selection) return false;
    Object.assign(view, {
      selection,
      dirty: false,
      error: '',
    });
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
