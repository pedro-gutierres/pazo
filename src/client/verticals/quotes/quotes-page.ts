import { resolveCharge } from '../../payments/payment-charges';
import { h } from 'preact';
import { firstOfferTab } from '../../../shared/business-presets';
import type { QuoteActionInput, QuoteRecord } from '../../../shared/quotes-contract';
import { mountScreen } from '../../components';
import type { NavigationOptions } from '../../core/dashboard-location';
import { showToast } from '../../core/feedback';
import { selectNavigationTab } from '../../core/router';
import { registerScreen } from '../../core/screens';
import { currentAccess, viewOnly } from '../../core/state';
import { dashboardMounts } from '../../dashboard/mounts';
import { focusAttendanceSimulation } from '../../simulation/simulation-hooks';
import { confirmAction } from '../../ui/confirmation-ui';
import {
  copyPaymentLink,
  paymentLinksAvailable,
  sendPaymentLink,
} from '../../payments/payment-links';
import { quotesApi } from './quotes-api';
import { QuotesScreen, type QuotesFilter, type QuotesScreenState } from './quotes-screen';

const POLL_INTERVAL_MS = 30_000;

let state: QuotesScreenState = {
  loading: false,
  error: '',
  quotes: [],
  total: 0,
  filter: 'active',
  busyQuoteId: null,
  openQuoteId: null,
  copyNotice: null,
};
/** Mercado Pago ligado: o sinal pendente ganha o botão "Mandar link". */
let canSendPaymentLink = false;
let pollTimer: number | null = null;
/** Pedidos esperando preço já vistos nesta visita, para avisar só os que chegaram depois. */
let seenWaiting: Set<string> | null = null;

function announceNewRequests(quotes: QuoteRecord[]) {
  const waiting = quotes.filter((quote) => quote.status === 'waiting');
  const fresh = seenWaiting ? waiting.filter((quote) => !seenWaiting!.has(quote.id)) : [];
  seenWaiting = new Set(waiting.map((quote) => quote.id));
  if (fresh.length === 1) {
    const name = fresh[0]!.customer_name?.trim().split(/\s+/)[0];
    showToast(`Chegou um pedido de orçamento${name ? ` de ${name}` : ''}.`, 'emerald');
  } else if (fresh.length > 1) {
    showToast(`Chegaram ${fresh.length} pedidos de orçamento.`, 'emerald');
  }
}

function set(patch: Partial<QuotesScreenState>) {
  state = { ...state, ...patch };
  paint();
}

function replace(quote: QuoteRecord) {
  return state.quotes.map((item) => (item.id === quote.id ? quote : item));
}

function paint() {
  const root = dashboardMounts.quotesRoot;
  if (!root) return;
  mountScreen(
    root,
    h(QuotesScreen, {
      state: { ...state, viewOnly: viewOnly.value },
      actions: {
        onFilter: (filter: QuotesFilter) => set({ filter, openQuoteId: null }),
        onRefresh: () => void fetchQuotes(false),
        onAct: act,
        onConfirmPayment: (chargeId, confirm) => void resolvePayment(chargeId, confirm),
        onDecline: (quote) => void decline(quote),
        ...(canSendPaymentLink
          ? { onSendPaymentLink: (quoteId: string) => void sendLink(quoteId) }
          : {}),
        onCopy: (text) => void copy(text),
        onDismissCopy: () => set({ copyNotice: null }),
        onOpenServices: () =>
          selectNavigationTab(firstOfferTab(currentAccess.value?.preset_id) ?? 'servicos'),
        onTestAsCustomer: () => {
          selectNavigationTab('atendimento');
          focusAttendanceSimulation();
        },
      },
    }),
  );
}

async function fetchQuotes(silent: boolean) {
  if (!silent) set({ loading: true, error: '' });
  try {
    const { quotes, total } = await quotesApi.listQuotes();
    announceNewRequests(quotes);
    set({ loading: false, error: '', quotes, total });
  } catch (err) {
    set({
      loading: false,
      error: err instanceof Error ? err.message : 'Não consegui carregar os orçamentos.',
    });
  }
}

const DONE_MESSAGES: Partial<Record<QuoteActionInput['action'], string>> = {
  approve: 'Anotei a aprovação.',
  done: 'Serviço concluído.',
  decline: 'Orçamento encerrado.',
  agreed_date: 'Data anotada.',
};

async function act(quoteId: string, input: QuoteActionInput): Promise<boolean> {
  if (state.busyQuoteId) return false;
  set({ busyQuoteId: quoteId, error: '' });
  try {
    const result = await quotesApi.act(quoteId, input);
    const delivered = result.delivery === undefined || result.delivery === 'sent';
    set({
      busyQuoteId: null,
      quotes: replace(result.quote),
      copyNotice:
        !delivered && result.message && result.delivery && result.delivery !== 'sent'
          ? {
              quoteNumber: result.quote.quote_number,
              reason: result.delivery,
              message: result.message,
            }
          : state.copyNotice,
    });
    const message =
      input.action === 'price'
        ? delivered
          ? `Mandei o orçamento #${result.quote.quote_number} para o cliente.`
          : ''
        : DONE_MESSAGES[input.action];
    if (message) showToast(message, 'emerald');
    return true;
  } catch (err) {
    set({
      busyQuoteId: null,
      error: err instanceof Error ? err.message : 'Não consegui atualizar o orçamento.',
    });
    return false;
  }
}

async function decline(quote: QuoteRecord) {
  const confirmed = await confirmAction({
    title: `Encerrar o orçamento #${quote.quote_number}?`,
    message: 'Ele vai para Recusados. O cliente não recebe nenhuma mensagem.',
    action: 'Encerrar',
  });
  if (confirmed) await act(quote.id, { action: 'decline', reason: '' });
}

async function resolvePayment(chargeId: string, confirm: boolean) {
  const quote = state.quotes.find((item) => item.proof?.charge_id === chargeId);
  set({ busyQuoteId: quote?.id ?? chargeId, error: '' });
  try {
    await resolveCharge(chargeId, confirm);
    showToast(confirm ? 'Sinal confirmado.' : 'Anotei que o sinal não chegou.', 'emerald');
    await fetchQuotes(true);
  } catch (err) {
    set({
      error: err instanceof Error ? err.message : 'Não consegui atualizar o pagamento.',
    });
  } finally {
    set({ busyQuoteId: null });
  }
}

async function sendLink(quoteId: string) {
  if (state.busyQuoteId) return;
  set({ busyQuoteId: quoteId, error: '' });
  try {
    const result = await sendPaymentLink('quote', quoteId);
    if (result.sent) showToast('Link do sinal mandado na conversa.', 'emerald');
    else await copyPaymentLink(result.url);
  } catch (err) {
    set({
      error: err instanceof Error ? err.message : 'Não deu para mandar o link agora.',
    });
  } finally {
    set({ busyQuoteId: null });
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Orçamento copiado.', 'emerald');
  } catch {
    showToast('Não consegui copiar. Selecione o texto e copie.', 'rose');
  }
}

function startPolling() {
  if (pollTimer !== null || typeof window === 'undefined') return;
  pollTimer = window.setInterval(() => {
    if (document.hidden || document.body.dataset.view !== 'orcamentos' || state.busyQuoteId) return;
    void fetchQuotes(true);
  }, POLL_INTERVAL_MS);
}

export async function loadQuotesPage(openQuoteId?: string): Promise<void> {
  // O Início só aponta orçamentos em andamento.
  set(openQuoteId ? { openQuoteId, filter: 'active' } : { openQuoteId: null });
  seenWaiting = null;
  startPolling();
  canSendPaymentLink = await paymentLinksAvailable();
  await fetchQuotes(false);
}

registerScreen('orcamentos', (options) =>
  loadQuotesPage((options as NavigationOptions | undefined)?.itemId),
);
