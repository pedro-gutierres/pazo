import type { QuoteDelivery, QuoteRecord } from '../../../shared/quotes-contract';
import { Button, cx, EmptyState, PartialListNote } from '../../components';
import { QuoteCard, type QuoteCardActions } from './quotes-card';

export type QuotesFilter = 'active' | 'done' | 'declined';

/** Orçamento que não chegou ao cliente: o texto fica pronto para o dono mandar do celular. */
export interface QuoteCopyNotice {
  quoteNumber: number;
  reason: Exclude<QuoteDelivery, 'sent'>;
  message: string;
}

export interface QuotesScreenState {
  /** Só acompanha: vê os orçamentos, sem dar preço nem mudar nada. */
  viewOnly?: boolean;
  loading: boolean;
  error: string;
  quotes: QuoteRecord[];
  /** Quantos existem no período, mesmo os que ficaram fora da lista. */
  total: number;
  filter: QuotesFilter;
  busyQuoteId: string | null;
  /** Orçamento que o Início mandou abrir. */
  openQuoteId?: string | null;
  copyNotice: QuoteCopyNotice | null;
}

export interface QuotesScreenActions extends QuoteCardActions {
  onFilter: (filter: QuotesFilter) => void;
  onRefresh: () => void;
  onCopy: (text: string) => void;
  onDismissCopy: () => void;
  onOpenServices: () => void;
  onTestAsCustomer: () => void;
}

const COPY_REASONS: Record<QuoteCopyNotice['reason'], string> = {
  window_closed:
    'O cliente escreveu há mais de 24 horas, e o WhatsApp só deixa responder dentro desse prazo. Copie o orçamento e mande do seu celular.',
  not_connected:
    'A conta desta conversa está desconectada. Copie o orçamento e mande do seu celular.',
  failed: 'Não consegui entregar agora. Copie o orçamento e mande do seu celular.',
  no_conversation: 'Este orçamento não veio de uma conversa. Copie e mande para o cliente.',
};

const COLUMNS = [
  ['waiting', 'Esperando preço'],
  ['sent', 'Enviados'],
  ['approved', 'Aprovados'],
] as const;

function CopyNotice({
  notice,
  actions,
}: {
  notice: QuoteCopyNotice;
  actions: QuotesScreenActions;
}) {
  return (
    <section
      id="quoteCopyNotice"
      role="alert"
      class="flex flex-col gap-2 rounded-xl border border-pz-attention/40 bg-pz-attention-soft p-4 text-sm"
    >
      <strong class="text-pz-ink">O orçamento #{notice.quoteNumber} não chegou ao cliente</strong>
      <p class="m-0 text-pz-muted">{COPY_REASONS[notice.reason]}</p>
      <pre class="m-0 whitespace-pre-wrap rounded-lg bg-pz-panel p-3 font-pz text-xs text-pz-ink">
        {notice.message}
      </pre>
      <div class="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => actions.onCopy(notice.message)}>
          Copiar orçamento
        </Button>
        <Button variant="ghost" onClick={actions.onDismissCopy}>
          Fechar
        </Button>
      </div>
    </section>
  );
}

/** Quadro de Orçamentos: esperando preço → enviados → aprovados, mais concluídos e recusados. */
export function QuotesScreen({
  state,
  actions,
}: {
  state: QuotesScreenState;
  actions: QuotesScreenActions;
}) {
  const by = (status: QuoteRecord['status']) => state.quotes.filter((q) => q.status === status);
  const done = by('done');
  const declined = by('declined');
  const activeTotal = state.quotes.length - done.length - declined.length;
  const card = (quote: QuoteRecord) => (
    <QuoteCard
      key={quote.id}
      quote={quote}
      busy={state.busyQuoteId === quote.id}
      viewOnly={state.viewOnly}
      highlighted={state.openQuoteId === quote.id}
      actions={actions}
    />
  );

  return (
    <div id="quotesBoard" class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div
          class="flex flex-wrap items-center gap-2"
          role="tablist"
          aria-label="Filtro de orçamentos"
        >
          {(
            [
              ['active', `Em andamento (${activeTotal})`],
              ['done', `Concluídos (${done.length})`],
              ['declined', `Recusados (${declined.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={state.filter === key}
              class={cx(
                'rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
                state.filter === key
                  ? 'border-pz-ink bg-pz-ink text-pz-on-primary'
                  : 'border-pz-line bg-pz-panel text-pz-ink hover:border-pz-control',
              )}
              onClick={() => actions.onFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <Button id="btnRefreshQuotes" variant="secondary" onClick={actions.onRefresh}>
          Atualizar
        </Button>
      </div>

      {state.error && (
        <p
          role="alert"
          class="m-0 rounded-xl border border-pz-danger/30 bg-pz-panel p-3 text-sm text-pz-danger"
        >
          {state.error}
        </p>
      )}

      {state.copyNotice && <CopyNotice notice={state.copyNotice} actions={actions} />}

      {state.loading && state.quotes.length === 0 ? (
        <p class="m-0 py-10 text-center text-sm text-pz-muted">Carregando orçamentos…</p>
      ) : state.quotes.length === 0 && state.viewOnly ? (
        <EmptyState title="Nenhum orçamento ainda" />
      ) : state.quotes.length === 0 ? (
        <EmptyState
          title="Os pedidos de orçamento aparecem aqui"
          action={
            <div class="flex flex-wrap gap-2">
              <Button variant="primary" onClick={actions.onOpenServices}>
                Ver serviços
              </Button>
              <Button variant="secondary" onClick={actions.onTestAsCustomer}>
                Testar como cliente
              </Button>
            </div>
          }
        >
          A IA pergunta o que precisa, junta as fotos e te avisa aqui. Você só responde o valor.
        </EmptyState>
      ) : state.filter === 'active' ? (
        <div class="grid gap-4 lg:grid-cols-3">
          {COLUMNS.map(([status, title]) => {
            const list = by(status);
            return (
              <section
                key={status}
                data-quotes-column={status}
                aria-label={title}
                class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-soft/50 p-3"
              >
                <header class="flex items-center justify-between px-1">
                  <h2 class="m-0 text-sm font-semibold text-pz-ink">{title}</h2>
                  <span class="rounded-full bg-pz-panel px-2 py-0.5 text-xs font-semibold tabular-nums text-pz-muted">
                    {list.length}
                  </span>
                </header>
                {list.length === 0 ? (
                  <p class="m-0 rounded-lg border border-dashed border-pz-line py-8 text-center text-xs text-pz-muted">
                    Nada por aqui agora.
                  </p>
                ) : (
                  list.map(card)
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {(state.filter === 'done' ? done : declined).length === 0 ? (
            <p class="col-span-full m-0 py-8 text-center text-sm text-pz-muted">
              {state.filter === 'done'
                ? 'Nenhum serviço concluído por aqui.'
                : 'Nenhum orçamento recusado por aqui.'}
            </p>
          ) : (
            (state.filter === 'done' ? done : declined).map(card)
          )}
        </div>
      )}
      <PartialListNote
        shown={state.quotes.length}
        total={state.total}
        rest="Os mais antigos ficam fora da lista."
      />
    </div>
  );
}
