import type {
  AttendanceSelection,
  AttendanceSelectionInput,
  AttendanceSelectionResponse,
} from '../../attendance/attendance-selection-contract';
import { catalogApi } from '../catalog/catalog-api';
import { apiJson } from '../core/fetch';
import { showToast } from '../core/feedback';
import { currentAccess } from '../core/state';
import { loadOnboarding, refreshAttendanceControls } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import { loadActivationPreferences } from './activation-preferences';
import type { ActivationOffersView } from './activation-offers-form';

const endpoint = '/api/attendance/selection';
let loaded: { workspace: string; vertical: 'agenda' | 'store'; view: ActivationOffersView } | null =
  null;
let loadError: { workspace: string; message: string } | null = null;
let sequence = 0;

export function activationOffersVertical() {
  const vertical = currentAccess.value?.vertical;
  return vertical === 'agenda' || vertical === 'store' ? vertical : null;
}

export function activationOffersView() {
  return loaded?.workspace === ruleWorkspace() && loaded.vertical === activationOffersVertical()
    ? loaded.view
    : null;
}

export function activationOffersError() {
  return loadError?.workspace === ruleWorkspace() ? loadError.message : '';
}

function fetchSelection(workspace: string, selection?: AttendanceSelectionInput) {
  return apiJson<AttendanceSelectionResponse>(
    endpoint,
    {
      headers: { 'X-Workspace-Slug': workspace, 'content-type': 'application/json' },
      ...(selection ? { method: 'PUT', body: JSON.stringify(selection) } : {}),
    },
    'Não consegui acessar as ofertas. Tente novamente.',
  );
}

export async function loadActivationOffers() {
  const vertical = activationOffersVertical();
  if (!vertical) return;
  const workspace = ruleWorkspace();
  const revision = ++sequence;
  const current = () =>
    sequence === revision &&
    ruleWorkspace() === workspace &&
    activationOffersVertical() === vertical;
  loadError = null;
  try {
    const [{ selection }, { items }] = await Promise.all([
      fetchSelection(workspace),
      catalogApi.list(workspace),
    ]);
    if (!current()) return;
    if (selection && selection.vertical !== vertical) return;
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
        offers: items.filter(
          (item) =>
            item.eligible &&
            (vertical === 'agenda'
              ? !item.kind || item.kind === 'service'
              : item.kind === 'physical' || item.kind === 'digital'),
        ),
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
      await loadActivationPreferences();
  }
}

export function changeActivationOffers(selection: AttendanceSelection) {
  const view = activationOffersView();
  if (!view) return;
  Object.assign(view, { selection, dirty: true, error: '' });
  refreshAttendanceControls();
}

export async function saveActivationOffers() {
  const view = activationOffersView();
  if (!view || view.saving || !view.dirty) return;
  const workspace = ruleWorkspace();
  view.saving = true;
  refreshAttendanceControls();
  try {
    const { selection } = await fetchSelection(workspace, view.selection);
    if (activationOffersView() !== view || !selection) return;
    Object.assign(view, {
      selection,
      dirty: false,
      error: '',
    });
    await loadOnboarding();
    if (activationOffersView() === view) await loadActivationPreferences();
    if (activationOffersView() === view)
      showToast('Ofertas salvas. Revise os canais para ligar a IA.', 'emerald');
  } catch (error) {
    if (activationOffersView() === view)
      view.error = error instanceof Error ? error.message : 'Não consegui salvar as ofertas.';
  } finally {
    view.saving = false;
    if (activationOffersView() === view) refreshAttendanceControls();
  }
}
