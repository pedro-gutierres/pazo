import type { ComponentChildren } from 'preact';
import { Badge, Button, cx, InstagramIcon, WhatsAppIcon } from '../components';
import { type Card, money, purchaseHistory, type Stage } from './crm-shared';

export type PipelineTotals = { stage_id: string; count: number; value_cents: number }[];

export type PipelineBoardState = {
  viewOnly?: boolean;
  mode: 'kanban' | 'list';
  stages: Stage[];
  cards: Card[];
  totals: PipelineTotals;
  pageSize: number;
  page: number;
  stagePages: Map<string, number>;
};

export type PipelineBoardActions = {
  onEdit: (card: Card, target?: string) => void;
  onOpenChat: (card: Card) => void;
  onPage: (page: number) => void;
  onStagePage: (stageId: string, page: number) => void;
};

const total = (totals: PipelineTotals, stageId: string) =>
  totals.find((row) => row.stage_id === stageId);

function sourceOf(card: Card) {
  return (
    card.attribution_campaign ||
    (card.attribution_source === 'meta_ctwa'
      ? 'Anúncio Meta'
      : card.attribution_source === 'meta_instagram'
        ? 'Anúncio no Instagram'
        : card.attribution_source === 'organic'
          ? 'Orgânica'
          : '')
  );
}

function Chip({ children }: { children: ComponentChildren }) {
  return (
    <span class="inline-flex h-[22px] max-w-full items-center truncate rounded bg-pz-soft px-2 text-xs font-medium text-pz-muted">
      {children}
    </span>
  );
}

function Paging({
  page,
  count,
  pageSize,
  onChange,
}: {
  page: number;
  count: number;
  pageSize: number;
  onChange: (page: number) => void;
}) {
  if (count <= pageSize && page === 1) return null;
  return (
    <div class="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        class="min-h-9 px-3 text-[13px]"
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
      >
        Anterior
      </Button>
      <Button
        variant="secondary"
        class="min-h-9 px-3 text-[13px]"
        disabled={page * pageSize >= count}
        onClick={() => onChange(page + 1)}
      >
        Próxima
      </Button>
    </div>
  );
}

function OpportunityCard({
  card,
  state,
  actions,
}: {
  card: Card;
  state: PipelineBoardState;
  actions: PipelineBoardActions;
}) {
  const channel =
    card.channel === 'whatsapp' || card.channel === 'instagram' ? card.channel : undefined;
  const stage = state.stages.find((entry) => entry.id === card.stage_id);
  const source = sourceOf(card);
  const won = card.stage_kind === 'won';
  return (
    <article
      data-crm-card={card.id}
      draggable={state.mode === 'kanban' && !state.viewOnly}
      onDragStart={(event) => event.dataTransfer?.setData('text/plain', card.id!)}
      class={cx(
        'flex min-w-0 flex-col gap-2.5 rounded-xl border border-pz-line bg-pz-panel p-3.5 transition-colors hover:border-pz-control',
        state.mode === 'kanban' && !state.viewOnly && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <div class="flex items-start justify-between gap-2">
        <strong class="min-w-0 truncate text-sm font-semibold text-pz-ink">
          {card.contact_name || card.external_contact_id || 'Contato'}
        </strong>
        {channel && (
          <Badge tone={channel}>
            {channel === 'instagram' ? <InstagramIcon size={12} /> : <WhatsAppIcon size={12} />}
            {channel === 'instagram' ? 'Instagram' : 'WhatsApp'}
          </Badge>
        )}
      </div>
      {state.mode === 'list' && <p class="m-0 text-[13px] text-pz-muted">{stage?.name ?? '—'}</p>}
      <p
        class={cx(
          'm-0 text-sm tabular-nums',
          won && card.sale_count ? 'font-semibold text-pz-success' : 'text-pz-ink',
        )}
      >
        {won && !card.sale_count ? 'Sem venda registrada' : money(card.display_value_cents ?? 0)}
      </p>
      {card.lost_reason && <p class="m-0 text-[13px] text-pz-danger">{card.lost_reason}</p>}
      {purchaseHistory(card) && (
        <p data-purchase-history class="m-0 text-[12px] text-pz-muted">
          {purchaseHistory(card)}
        </p>
      )}
      {(source || card.tags.length > 0) && (
        <div class="flex flex-wrap gap-1">
          {source && <Chip>{source}</Chip>}
          {card.tags.map((tag) => (
            <Chip key={tag.name}>{tag.name + (tag.applied_by === 'ai' ? ' · IA' : '')}</Chip>
          ))}
        </div>
      )}
      <div class="flex flex-wrap gap-2 border-t border-pz-line pt-2.5">
        {!state.viewOnly && (
          <Button
            variant="secondary"
            class="min-h-8 px-3 text-[13px]"
            onClick={() => actions.onEdit(card)}
          >
            Editar
          </Button>
        )}
        {channel && (
          <Button
            variant="ghost"
            class="min-h-8 px-3 text-[13px]"
            onClick={() => actions.onOpenChat(card)}
          >
            Abrir chat
          </Button>
        )}
      </div>
    </article>
  );
}

function Column({
  stage,
  state,
  actions,
}: {
  stage: Stage;
  state: PipelineBoardState;
  actions: PipelineBoardActions;
}) {
  const totals = total(state.totals, stage.id);
  const count = totals?.count ?? 0;
  const cards = state.cards.filter((card) => card.stage_id === stage.id);
  return (
    <section
      aria-label={stage.name}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const id = event.dataTransfer?.getData('text/plain');
        const card = state.cards.find((item) => item.id === id);
        if (!state.viewOnly && card && card.stage_id !== stage.id) actions.onEdit(card, stage.id);
      }}
      class="flex min-w-0 flex-col gap-2.5 rounded-xl bg-pz-soft p-2.5"
    >
      <header class="flex items-center justify-between gap-2 px-1.5 pt-1">
        <h2 class="m-0 flex min-w-0 items-center gap-2 text-sm font-semibold text-pz-ink">
          <span
            aria-hidden="true"
            class="h-2 w-2 shrink-0 rotate-45 rounded-[1px]"
            style={{ background: stage.color }}
          />
          <span class="truncate">{stage.name}</span>
        </h2>
        <span class="shrink-0 text-[12px] tabular-nums text-pz-muted">
          {count} · {money(totals?.value_cents ?? 0)}
        </span>
      </header>
      {cards.map((card) => (
        <OpportunityCard key={card.id} card={card} state={state} actions={actions} />
      ))}
      {!count && (
        <p class="m-0 px-1.5 pb-2 text-[13px] text-pz-muted">Nenhum contato nesta etapa</p>
      )}
      <Paging
        page={state.stagePages.get(stage.id) ?? 1}
        count={count}
        pageSize={state.pageSize}
        onChange={(next) => actions.onStagePage(stage.id, next)}
      />
    </section>
  );
}

/** Quadro do Funil: colunas por estágio (Kanban) ou lista paginada. */
export function PipelineBoard({
  state,
  actions,
}: {
  state: PipelineBoardState;
  actions: PipelineBoardActions;
}) {
  if (state.mode === 'kanban')
    return (
      <div class="grid auto-cols-[minmax(248px,1fr)] grid-flow-col items-start gap-3 overflow-x-auto pb-2">
        {state.stages.map((stage) => (
          <Column key={stage.id} stage={stage} state={state} actions={actions} />
        ))}
      </div>
    );
  const count = state.totals.reduce((sum, row) => sum + row.count, 0);
  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap gap-1.5">
        {state.stages.map((stage) => (
          <Chip key={stage.id}>
            {stage.name} · {money(total(state.totals, stage.id)?.value_cents ?? 0)}
          </Chip>
        ))}
      </div>
      {state.cards.map((card) => (
        <OpportunityCard key={card.id} card={card} state={state} actions={actions} />
      ))}
      {!count && <p class="m-0 text-[13px] text-pz-muted">Nenhuma oportunidade encontrada.</p>}
      <Paging page={state.page} count={count} pageSize={state.pageSize} onChange={actions.onPage} />
    </div>
  );
}
