import type { HomePending, HomeStep, WorkspaceHome } from '../../app/workspace-home-contract';
import {
  BUSINESS_PRESETS,
  OFFER_PAGE_TABS,
  offerPageVocabulary,
  type HomeNumberId,
  type PresetId,
} from '../../shared/business-presets';
import { channelNames } from '../../shared/dashboard-navigation';
import { Button, cx, Diamond } from '../components';
import {
  type HomeOwnerActions,
  type OwnerAnswerState,
  OwnerQuestions,
  QuickActions,
  type QuickState,
} from './home-owner';

export type HomeShortcut = { tab: string; label: string };

export type HomeScreenState = {
  home: WorkspaceHome | null;
  loading: boolean;
  error: string;
  /** Atalhos do dia a dia (as telas do menu do negócio, sem o próprio Início). */
  shortcuts: readonly HomeShortcut[];
  growing: boolean;
  /** Respostas do dono em Pede você, por pergunta. */
  answers: Record<string, OwnerAnswerState>;
  /** Ajuste rápido aberto na janela. */
  quick: QuickState | null;
};

export type HomeScreenActions = HomeOwnerActions & {
  onRebuild: () => void;
  onGrow: (presetId: PresetId) => void;
  onRetry: () => void;
};

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const count = new Intl.NumberFormat('pt-BR');

type NumberCopy = { one: string; many: string; format?: 'money' | 'minutes' };

const NUMBER_COPY: Record<HomeNumberId, NumberCopy> = {
  appointments_today: { one: 'horário marcado hoje', many: 'horários marcados hoje' },
  confirmed_today: { one: 'confirmado hoje', many: 'confirmados hoje' },
  new_contacts: { one: 'contato novo hoje', many: 'contatos novos hoje' },
  sales_today: { one: 'venda hoje', many: 'vendas hoje' },
  sales_revenue: { one: 'vendidos hoje', many: 'vendidos hoje', format: 'money' },
  converted: { one: 'contato virou venda', many: 'contatos viraram venda' },
  orders_today: { one: 'pedido hoje', many: 'pedidos hoje' },
  orders_open: { one: 'em preparo agora', many: 'em preparo agora' },
  orders_revenue: { one: 'em pedidos hoje', many: 'em pedidos hoje', format: 'money' },
  orders_prep_minutes: {
    one: 'de preparo, em média',
    many: 'de preparo, em média',
    format: 'minutes',
  },
  quotes_waiting: { one: 'esperando seu preço', many: 'esperando seu preço' },
  quotes_sent: { one: 'enviado sem resposta', many: 'enviados sem resposta' },
  quotes_approved_month: { one: 'aprovado no mês', many: 'aprovados no mês' },
  quotes_approved_month_value: {
    one: 'aprovados no mês',
    many: 'aprovados no mês',
    format: 'money',
  },
  returns_booked: { one: 'retorno marcado', many: 'retornos marcados' },
};

function numberValue(value: number, format: NumberCopy['format']) {
  if (format === 'money') return money.format(value / 100);
  if (format === 'minutes') return `${count.format(value)} min`;
  return count.format(value);
}

/** Palavra da página de oferta que o passo abre (Serviços, Cardápio, Produtos…). */
function offerLabel(home: WorkspaceHome, tab: string) {
  const entry = BUSINESS_PRESETS[home.preset_id].offerPages.find(
    ({ page }) => OFFER_PAGE_TABS[page] === tab,
  );
  return entry
    ? offerPageVocabulary(home.preset_id, entry.page, home.niche_template).label
    : 'Ofertas';
}

type StepCopy = { title: string; action: string };

function stepCopy(step: HomeStep, home: WorkspaceHome): StepCopy {
  const vertical = BUSINESS_PRESETS[home.preset_id].vertical;
  switch (step.id) {
    case 'hours':
      return { title: 'Quando você atende?', action: 'Abrir a Agenda' };
    case 'offers':
      return {
        title:
          vertical === 'quotes'
            ? 'Quais serviços você orça?'
            : home.preset_id === 'link_sales'
              ? 'Quais produtos você vende pelo link?'
              : 'O que você vende?',
        action: `Abrir ${offerLabel(home, step.tab)}`,
      };
    case 'delivery_pix':
      return {
        title: 'Como o pedido chega e como te pagam?',
        action: 'Combinar entrega e pagamento',
      };
    case 'qualification':
      return {
        title: 'O que perguntar antes de passar o contato para você?',
        action: 'Montar as perguntas',
      };
    case 'deposit_pix':
      return { title: 'Você cobra sinal para fechar?', action: 'Combinar o sinal' };
    case 'test':
      return {
        title:
          vertical === 'orders'
            ? 'Faça um pedido de teste'
            : vertical === 'quotes'
              ? 'Peça um orçamento de teste'
              : 'Converse com a IA como se fosse um cliente',
        action: 'Testar agora',
      };
    case 'connect':
      return step.tab === 'atendimento'
        ? { title: 'Ligue a IA para atender sozinha', action: 'Ligar a IA' }
        : { title: 'Conecte seu WhatsApp', action: 'Conectar o WhatsApp' };
  }
}

function pendingText(item: HomePending) {
  const n = item.count;
  switch (item.id) {
    case 'pix_to_check':
      return n === 1 ? '1 Pix para conferir' : `${n} Pix para conferir`;
    case 'waiting_conversations':
      return n === 1 ? '1 conversa esperando você' : `${n} conversas esperando você`;
    case 'channel_down':
      return `O ${item.tab.endsWith('instagram') ? channelNames.instagram : channelNames.whatsapp} desconectou`;
    case 'stalled_quotes':
      return n === 1
        ? '1 orçamento enviado ficou sem resposta'
        : `${n} orçamentos enviados ficaram sem resposta`;
    case 'online_payments':
      return `Você já conferiu ${n} Pix à mão. Quer que o Mercado Pago confira por você?`;
    case 'grave_cases':
      return n === 1 ? '1 cliente precisa de você agora' : `${n} clientes precisam de você agora`;
    case 'owner_questions':
      return n === 1 ? '1 pergunta da IA para você' : `${n} perguntas da IA para você`;
  }
}

const pendingAction: Record<HomePending['id'], string> = {
  pix_to_check: 'Conferir',
  waiting_conversations: 'Responder',
  channel_down: 'Reconectar',
  stalled_quotes: 'Ver orçamentos',
  online_payments: 'Conectar',
  grave_cases: 'Abrir',
  owner_questions: 'Responder',
};

function Journey({ home, actions }: { home: WorkspaceHome; actions: HomeScreenActions }) {
  const required = home.journey.filter((step) => !step.optional);
  const done = required.filter((step) => step.done).length;
  // O próximo passo é o primeiro que falta; os outros continuam a um toque.
  const next = home.journey.find((step) => !step.done && !step.optional);
  return (
    <section class="flex flex-col gap-4" aria-labelledby="homeJourneyTitle" data-home-journey>
      <div class="flex flex-col gap-1">
        <h2 id="homeJourneyTitle" class="m-0 text-xl font-semibold text-pz-ink">
          Falta pouco para a IA atender
        </h2>
        <p class="m-0 text-sm text-pz-muted" data-home-progress>
          {done} de {required.length}
        </p>
      </div>
      <ol class="m-0 flex list-none flex-col gap-2 p-0">
        {home.journey.map((step) => {
          const copy = stepCopy(step, home);
          const current = step === next;
          return (
            <li
              key={step.id}
              data-home-step={step.id}
              data-done={step.done ? 'true' : 'false'}
              class={cx(
                'flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-pz-panel p-4',
                current ? 'border-pz-ink' : 'border-pz-line',
              )}
            >
              <div class="flex min-w-0 items-center gap-3">
                <span
                  class={cx(
                    'flex h-6 w-6 shrink-0 items-center justify-center',
                    step.done ? 'text-pz-ink' : 'text-pz-line',
                  )}
                >
                  <Diamond size={10} />
                </span>
                <div class="flex min-w-0 flex-col">
                  <span
                    class={cx('text-sm font-semibold', step.done ? 'text-pz-muted' : 'text-pz-ink')}
                  >
                    {copy.title}
                  </span>
                  {step.optional && !step.done && (
                    <span class="text-[13px] text-pz-muted">Se não cobra, pode pular.</span>
                  )}
                </div>
              </div>
              {!step.done && (
                <Button
                  variant={current ? 'primary' : 'secondary'}
                  data-home-open={step.tab}
                  onClick={() => actions.onOpen(step.tab)}
                >
                  {copy.action}
                </Button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Today({ home, actions }: { home: WorkspaceHome; actions: HomeScreenActions }) {
  // As perguntas da IA aparecem inteiras em Pede você, logo abaixo.
  const pending = home.pending.filter((item) => item.id !== 'owner_questions');
  return (
    <section class="flex flex-col gap-4" aria-labelledby="homeTodayTitle" data-home-today>
      <h2 id="homeTodayTitle" class="m-0 text-xl font-semibold text-pz-ink">
        Hoje
      </h2>
      {pending.length > 0 && (
        <ul class="m-0 flex list-none flex-col gap-2 p-0" data-home-pending>
          {pending.map((item) => (
            <li
              key={item.id + item.tab}
              data-home-pending-item={item.id}
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-ink bg-pz-panel p-4"
            >
              <span class="text-sm font-semibold text-pz-ink">{pendingText(item)}</span>
              <Button data-home-open={item.tab} onClick={() => actions.onOpen(item.tab)}>
                {pendingAction[item.id]}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ul class="m-0 grid list-none grid-cols-2 gap-3 p-0 md:grid-cols-4" data-home-numbers>
        {home.numbers.map(({ id, value }) => {
          const copy = NUMBER_COPY[id];
          return (
            <li
              key={id}
              data-home-number={id}
              class="flex flex-col gap-1 rounded-xl border border-pz-line bg-pz-panel p-4"
            >
              <strong class="text-[26px] font-semibold leading-tight tabular-nums text-pz-ink">
                {numberValue(value, copy.format)}
              </strong>
              <span class="text-[13px] text-pz-muted">{value === 1 ? copy.one : copy.many}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Shortcuts({
  shortcuts,
  actions,
}: {
  shortcuts: readonly HomeShortcut[];
  actions: HomeScreenActions;
}) {
  if (!shortcuts.length) return null;
  return (
    <nav aria-label="Atalhos" class="flex flex-wrap gap-2" data-home-shortcuts>
      {shortcuts.map((item) => (
        <Button
          key={item.tab}
          variant="secondary"
          data-home-shortcut={item.tab}
          onClick={() => actions.onOpen(item.tab)}
        >
          {item.label}
        </Button>
      ))}
    </nav>
  );
}

/**
 * Caminho de crescimento (hoje só Agenda → Agenda com produtos). No Início, aparece quando
 * clientes pediram produto nas conversas; a página Serviços oferece o mesmo caminho a qualquer hora.
 */
function Growth({ state, actions }: { state: HomeScreenState; actions: HomeScreenActions }) {
  const target = state.home?.growth.find((id) => id === 'agenda_services_products');
  const requests = state.home?.product_requests ?? 0;
  if (!target || requests < 1) return null;
  return (
    <section
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel p-4"
      data-home-growth={target}
    >
      <div class="flex min-w-0 flex-col">
        <span class="text-sm font-semibold text-pz-ink">
          {requests === 1
            ? 'Um cliente quis comprar um produto'
            : `${requests} clientes quiseram comprar produtos`}
        </span>
        <span class="text-[13px] text-pz-muted">Quer vender produtos por aqui também?</span>
      </div>
      <Button
        id="btnHomeGrowProducts"
        disabled={state.growing}
        onClick={() => actions.onGrow(target)}
      >
        {state.growing ? 'Preparando…' : 'Quero vender produtos'}
      </Button>
    </section>
  );
}

export function HomeScreen({
  state,
  actions,
}: {
  state: HomeScreenState;
  actions: HomeScreenActions;
}) {
  const { home } = state;
  if (!home) {
    return (
      <div class="flex flex-col items-start gap-3 py-6" data-home-status>
        <p class="m-0 text-sm text-pz-muted" role={state.error ? 'alert' : 'status'}>
          {state.error || 'Carregando…'}
        </p>
        {state.error && <Button onClick={actions.onRetry}>Tentar de novo</Button>}
      </div>
    );
  }
  return (
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-6 py-2" data-home-live={home.live}>
      {home.live ? (
        <Today home={home} actions={actions} />
      ) : (
        <Journey home={home} actions={actions} />
      )}
      <OwnerQuestions home={home} answers={state.answers} actions={actions} />
      {home.live && <QuickActions home={home} quick={state.quick} actions={actions} />}
      {home.live && <Shortcuts shortcuts={state.shortcuts} actions={actions} />}
      <Growth state={state} actions={actions} />
      {home.can_rebuild && (
        <button
          type="button"
          id="btnHomeRebuild"
          class="self-start border-0 bg-transparent p-0 text-[13px] text-pz-muted underline hover:text-pz-ink"
          onClick={actions.onRebuild}
        >
          Não era bem isso? Conte de novo
        </button>
      )}
    </div>
  );
}
