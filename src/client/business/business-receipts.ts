import { signal } from '@preact/signals';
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
import type { BusinessReceiptsProps, PixState, ReceiptsDraft } from './business-receipts-section';

// Recebimentos, em Configurações: a chave Pix do negócio, o sinal dos orçamentos e o Mercado Pago.
const pixState = signal<PixState | null>(null);
let saved: ReceiptsDraft = { pix_key: '', pix_recipient_name: '' };

const pix = ({ pix_key, pix_recipient_name }: ReceiptsDraft) => ({ pix_key, pix_recipient_name });

/** Onde o modelo guarda os recebimentos; `null` em quem não cobra por Pix na conversa. */
function receiptsApi() {
  const vertical = currentAccess.value?.vertical;
  if (vertical === 'orders')
    return {
      read: async () => pix((await ordersApi.getAttendance()).attendance),
      save: async (draft: ReceiptsDraft) => pix((await ordersApi.savePix(pix(draft))).attendance),
    };
  if (vertical === 'quotes') {
    const pick = (source: ReceiptsDraft) => ({
      ...pix(source),
      deposit_percent: source.deposit_percent ?? 0,
    });
    return {
      read: async () => pick((await quotesApi.getAttendance()).attendance),
      save: async (draft: ReceiptsDraft) => pick((await quotesApi.savePix(pick(draft))).attendance),
    };
  }
  return null;
}

const isDirty = () => {
  const draft = pixState.value?.draft;
  return Boolean(
    draft &&
      (draft.pix_key !== saved.pix_key ||
        draft.pix_recipient_name !== saved.pix_recipient_name ||
        draft.deposit_percent !== saved.deposit_percent),
  );
};

async function loadPix() {
  const api = receiptsApi();
  if (!api) {
    pixState.value = null;
    return;
  }
  // O que a pessoa está digitando não é trocado pelo que chega depois.
  if (isDirty()) return;
  try {
    saved = await api.read();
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
  const api = receiptsApi();
  if (!state?.draft || state.saving || !api) return false;
  pixState.value = { ...state, saving: true, error: '' };
  try {
    saved = await api.save(state.draft);
    pixState.value = { draft: saved, saving: false, error: '' };
    showToast('Recebimentos atualizados.', 'emerald');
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
