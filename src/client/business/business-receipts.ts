import { signal } from '@preact/signals';
import type { PixReceipt } from '../../shared/pix-contract';
import type { VerticalId } from '../../shared/vertical-contract';
import {
  integrationsActions,
  integrationsState,
  loadIntegrations,
} from '../channels/integrations-panel';
import { dashboardContext } from '../core/context';
import { showToast } from '../core/feedback';
import { registerPendingEdit } from '../core/pending-edits';
import { currentAccess } from '../core/state';
import { ordersApi } from '../verticals/orders/orders-api';
import { quotesApi } from '../verticals/quotes/quotes-api';
import type { BusinessReceiptsProps, PixState } from './business-receipts-section';

// Recebimentos, em Configurações: a chave Pix do negócio e o Mercado Pago.
const emptyPix = (): PixReceipt => ({ pix_key: '', pix_recipient_name: '' });
const pixState = signal<PixState | null>(null);
let saved = emptyPix();

function pixApi(vertical: VerticalId | undefined) {
  if (vertical === 'orders') return ordersApi;
  if (vertical === 'quotes') return quotesApi;
  return null;
}

const pick = (source: PixReceipt): PixReceipt => ({
  pix_key: source.pix_key,
  pix_recipient_name: source.pix_recipient_name,
});

const isDirty = () => {
  const draft = pixState.value?.draft;
  return Boolean(
    draft &&
      (draft.pix_key !== saved.pix_key || draft.pix_recipient_name !== saved.pix_recipient_name),
  );
};

async function loadPix() {
  const api = pixApi(currentAccess.value?.vertical);
  if (!api) {
    pixState.value = null;
    return;
  }
  // O que a pessoa está digitando não é trocado pelo que chega depois.
  if (isDirty()) return;
  try {
    const { attendance } = await api.getAttendance();
    saved = pick(attendance);
    pixState.value = { draft: saved, saving: false, error: '' };
  } catch {
    pixState.value = {
      draft: null,
      saving: false,
      error: 'Não foi possível abrir a chave Pix. Recarregue a página.',
    };
  }
}

async function savePix(): Promise<boolean> {
  const state = pixState.value;
  const api = pixApi(currentAccess.value?.vertical);
  if (!state?.draft || state.saving || !api) return false;
  pixState.value = { ...state, saving: true, error: '' };
  try {
    const { attendance } = await api.savePix(state.draft);
    saved = pick(attendance);
    pixState.value = { draft: saved, saving: false, error: '' };
    showToast('Pix atualizado.', 'emerald');
    return true;
  } catch (error) {
    pixState.value = {
      ...state,
      saving: false,
      error: error instanceof Error ? error.message : 'Não foi possível salvar o Pix.',
    };
    return false;
  }
}

export async function loadReceipts() {
  await Promise.all([loadPix(), loadIntegrations()]);
}

export function receiptsProps(): BusinessReceiptsProps {
  return {
    pix: pixState.value,
    vertical: currentAccess.value?.vertical,
    integrations: integrationsState.value,
    actions: {
      onPix: (patch) => {
        const state = pixState.value;
        if (state?.draft) pixState.value = { ...state, draft: { ...state.draft, ...patch } };
      },
      onSavePix: () => void savePix(),
      integration: integrationsActions,
    },
  };
}

/** Redesenha quem mostra os Recebimentos quando o Pix ou o Mercado Pago mudam. */
export function onReceiptsChange(redraw: () => void) {
  pixState.subscribe(() => redraw());
  integrationsState.subscribe(() => redraw());
}

registerPendingEdit({
  id: 'business-receipts',
  screenKey: 'workspace-settings',
  sectionLabel: 'Recebimentos',
  workspaceSlug: dashboardContext.workspaceSlug || '',
  isDirty,
  isSaving: () => pixState.value?.saving === true,
  canSave: () => true,
  save: savePix,
  discard: () => {
    if (pixState.value) pixState.value = { draft: saved, saving: false, error: '' };
  },
});
