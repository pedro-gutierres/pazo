import { useState } from 'preact/hooks';
import {
  formatBrlCents,
  nextOrderStatus,
  orderNextActionLabel,
  orderPaymentMethodLabel,
  orderStatusLabel,
  type ManualOrderInput,
  type OrderDeliveryZone,
  type OrderRecord,
  type OrderStatus,
} from '../../../shared/orders-contract';
import { Badge, Button, cx, EmptyState } from '../../components';
import { PazoIcon } from '../../components/pazo-icon';
import { OrdersManualForm } from './orders-manual-form';

export type OrdersFilter = 'active' | 'done' | 'canceled';

export interface OrdersScreenState {
  /** Só acompanha: vê os pedidos, sem mudar, cobrar nem anotar. */
  viewOnly?: boolean;
  loading: boolean;
  error: string;
  orders: OrderRecord[];
  zones: OrderDeliveryZone[];
  filter: OrdersFilter;
  soundEnabled: boolean;
  busyOrderId: string | null;
  creating: boolean;
  /** Mercado Pago ligado: o pedido sem pagamento ganha o botão "Mandar link". */
  canSendPaymentLink: boolean;
}

export interface OrdersScreenActions {
  onFilter: (filter: OrdersFilter) => void;
  onToggleSound: () => void;
  onRefresh: () => void;
  onAdvanceStatus: (orderId: string, status: OrderStatus) => void;
  onCancelOrder: (orderId: string) => void;
  onConfirmPayment: (chargeId: string, confirm: boolean) => void;
  onSendPaymentLink: (orderId: string) => void;
  onPrintOrder: (order: OrderRecord) => void;
  onCreateOrder: (input: ManualOrderInput) => Promise<boolean>;
  onOpenMenu: () => void;
  onOpenAttendance: () => void;
}

function paymentBadge(order: OrderRecord) {
  if (order.payment_status === 'paid')
    return order.proof?.provider === 'mercadopago' ? 'Pago pelo Mercado Pago' : 'Pago';
  if (order.payment_status === 'informed') return 'Conferir Pix';
  if (order.payment_status === 'on_delivery') return 'Na entrega';
  return order.status === 'awaiting_payment' ? 'Esperando pagamento' : 'Aguardando';
}

function OrderCard({
  order,
  busy,
  canSendLink,
  viewOnly,
  actions,
}: {
  order: OrderRecord;
  busy: boolean;
  canSendLink: boolean;
  viewOnly?: boolean;
  actions: OrdersScreenActions;
}) {
  const sendLink =
    !viewOnly &&
    canSendLink &&
    order.payment_status === 'pending' &&
    order.status !== 'done' &&
    order.status !== 'canceled' &&
    (order.payment_method === 'pix' || order.payment_method === 'link');
  const nextStatus = nextOrderStatus(order.status, order.fulfillment_type);
  const nextLabel = orderNextActionLabel(order.status, order.fulfillment_type);
  const hasInformedProof =
    order.payment_status === 'informed' && order.proof?.charge_status === 'informed';

  return (
    <article
      data-order-id={order.id}
      data-order-status={order.status}
      class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-panel p-4"
    >
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-base font-bold tabular-nums text-pz-ink">#{order.order_number}</span>
            <span class="truncate text-sm font-semibold text-pz-ink">
              {order.customer_name || 'Cliente'}
            </span>
          </div>
          <p class="m-0 mt-0.5 text-xs text-pz-muted">
            {order.created_at.replace('T', ' ').slice(11, 16)}
            {order.customer_phone ? ` · ${order.customer_phone}` : ''}
            {order.customer_email ? ` · ${order.customer_email}` : ''}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">
            {order.fulfillment_type === 'delivery' ? 'Entrega' : 'Retirada'}
          </Badge>
          {order.scheduled_for && <Badge tone="attention">Encomenda</Badge>}
        </div>
      </div>

      {order.scheduled_for && (
        <p class="m-0 rounded-lg bg-pz-soft px-3 py-1.5 text-xs font-medium text-pz-ink">
          Para: {order.scheduled_for}
        </p>
      )}

      <ul class="m-0 flex list-none flex-col gap-2 border-y border-pz-line py-2.5 pl-0">
        {order.items.map((item) => (
          <li key={item.id} class="flex flex-col gap-0.5 text-sm">
            <div class="flex items-baseline justify-between gap-2">
              <span class="font-medium text-pz-ink">
                {item.quantity}x {item.name}
              </span>
              <span class="shrink-0 text-xs tabular-nums text-pz-muted">
                {formatBrlCents(item.total_cents)}
              </span>
            </div>
            {item.options.length > 0 && (
              <p class="m-0 text-xs text-pz-muted">
                {item.options
                  .map((opt) => (opt.half ? `½ ${opt.option_name}` : opt.option_name))
                  .join(' · ')}
              </p>
            )}
            {item.notes && <p class="m-0 text-xs italic text-pz-muted">Obs: {item.notes}</p>}
          </li>
        ))}
      </ul>

      {order.fulfillment_type === 'delivery' && order.delivery_address_text && (
        <div class="text-xs text-pz-muted">
          <strong class="text-pz-ink">
            {order.delivery_zone_name ? `${order.delivery_zone_name}: ` : 'Endereço: '}
          </strong>
          {order.delivery_address_text}
        </div>
      )}

      <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div class="flex flex-col">
          <span class="text-base font-bold tabular-nums text-pz-ink">
            {formatBrlCents(order.total_cents)}
          </span>
          <span class="text-xs text-pz-muted">
            {orderPaymentMethodLabel(order.payment_method)}
            {order.payment_method === 'cash' &&
            order.change_for_cents &&
            order.change_for_cents > order.total_cents
              ? ` · Troco p/ ${formatBrlCents(order.change_for_cents)}`
              : ''}
          </span>
        </div>
        <Badge
          tone={
            order.payment_status === 'paid'
              ? 'success'
              : order.payment_status === 'informed'
                ? 'attention'
                : 'neutral'
          }
          marker
        >
          {paymentBadge(order)}
        </Badge>
      </div>

      {hasInformedProof && order.proof && (
        <div
          data-order-proof={order.proof.charge_id}
          class="flex flex-col gap-2 rounded-lg border border-pz-attention/40 bg-pz-attention-soft p-3 text-xs"
        >
          <p class="m-0 font-semibold text-pz-ink">Pagamento informado — conferir</p>
          <p class="m-0 text-pz-muted">
            {order.proof.amount_cents ? `Valor: ${formatBrlCents(order.proof.amount_cents)}` : ''}
            {order.proof.recipient_name ? ` · Para: ${order.proof.recipient_name}` : ''}
            {order.proof.proof_reference ? ` · Cód: ${order.proof.proof_reference.slice(-8)}` : ''}
          </p>
          {order.proof.warnings.length > 0 && (
            <ul class="m-0 list-disc pl-4 text-pz-danger">
              {order.proof.warnings.map((warn, idx) => (
                <li key={idx}>{warn}</li>
              ))}
            </ul>
          )}
          {!viewOnly && (
            <div class="flex flex-wrap gap-2">
              <Button
                variant="primary"
                data-confirm-order-payment={order.proof.charge_id}
                disabled={busy}
                onClick={() => actions.onConfirmPayment(order.proof!.charge_id, true)}
              >
                Confirmar pagamento
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => actions.onConfirmPayment(order.proof!.charge_id, false)}
              >
                Não recebi
              </Button>
            </div>
          )}
        </div>
      )}

      {order.cancel_reason === 'payment_expired' && (
        <p class="m-0 text-xs text-pz-muted">O link de pagamento venceu sem pagamento.</p>
      )}

      {order.notes && (
        <p class="m-0 rounded-lg bg-pz-soft px-3 py-1.5 text-xs text-pz-muted">
          Obs: {order.notes}
        </p>
      )}

      <div class="mt-auto flex flex-wrap items-center gap-2 pt-1">
        {!viewOnly && nextStatus && nextLabel && (
          <Button
            variant="primary"
            class="min-h-[44px] flex-1 text-sm"
            data-advance-order={order.id}
            disabled={busy}
            onClick={() => actions.onAdvanceStatus(order.id, nextStatus)}
          >
            {nextLabel}
          </Button>
        )}
        {sendLink && (
          <Button
            variant="secondary"
            class="min-h-[44px]"
            data-send-payment-link={order.id}
            disabled={busy}
            onClick={() => actions.onSendPaymentLink(order.id)}
          >
            Mandar link
          </Button>
        )}
        <Button
          variant="secondary"
          class="min-h-[44px]"
          aria-label={`Imprimir pedido #${order.order_number}`}
          onClick={() => actions.onPrintOrder(order)}
        >
          <PazoIcon name="printer" class="h-4 w-4" />
        </Button>
        {!viewOnly && order.status !== 'done' && order.status !== 'canceled' && (
          <Button
            variant="ghost"
            class="min-h-[44px] text-pz-danger"
            disabled={busy}
            onClick={() => actions.onCancelOrder(order.id)}
          >
            Cancelar
          </Button>
        )}
      </div>
    </article>
  );
}

/** Tela principal de operação de Pedidos: colunas de status com um toque, aviso sonoro e impressão. */
export function OrdersScreen({
  state,
  actions,
}: {
  state: OrdersScreenState;
  actions: OrdersScreenActions;
}) {
  const [showNewForm, setShowNewForm] = useState(false);

  const awaitingOrders = state.orders.filter((o) => o.status === 'awaiting_payment');
  const newOrders = state.orders.filter((o) => o.status === 'new');
  const preparingOrders = state.orders.filter((o) => o.status === 'preparing');
  const outOrders = state.orders.filter((o) => o.status === 'out' || o.status === 'ready');
  const doneOrders = state.orders.filter((o) => o.status === 'done');
  const canceledOrders = state.orders.filter((o) => o.status === 'canceled');

  const activeTotal = newOrders.length + preparingOrders.length + outOrders.length;

  return (
    <div id="ordersBoard" class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div
          class="flex flex-wrap items-center gap-2"
          role="tablist"
          aria-label="Filtro de pedidos"
        >
          {(
            [
              ['active', `Em andamento (${activeTotal})`],
              ['done', `Entregues (${doneOrders.length})`],
              ['canceled', `Cancelados (${canceledOrders.length})`],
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

        <div class="flex flex-wrap items-center gap-2">
          <Button
            id="btnOrdersSound"
            variant="secondary"
            aria-pressed={state.soundEnabled}
            onClick={actions.onToggleSound}
          >
            <PazoIcon name="volume" class="h-4 w-4" />
            {state.soundEnabled ? 'Som ligado' : 'Som desligado'}
          </Button>
          <Button id="btnRefreshOrders" variant="secondary" onClick={actions.onRefresh}>
            Atualizar
          </Button>
          {!state.viewOnly && (
            <Button
              id="btnNewManualOrder"
              variant="primary"
              onClick={() => setShowNewForm((prev) => !prev)}
            >
              Novo pedido
            </Button>
          )}
        </div>
      </div>

      {state.error && (
        <p
          role="alert"
          class="m-0 rounded-xl border border-pz-danger/30 bg-pz-panel p-3 text-sm text-pz-danger"
        >
          {state.error}
        </p>
      )}

      {showNewForm && (
        <OrdersManualForm
          zones={state.zones}
          creating={state.creating}
          onSubmit={actions.onCreateOrder}
          onClose={() => setShowNewForm(false)}
        />
      )}

      {state.loading && state.orders.length === 0 ? (
        <p class="m-0 py-10 text-center text-sm text-pz-muted">Carregando pedidos…</p>
      ) : state.orders.length === 0 && state.viewOnly ? (
        <EmptyState title="Nenhum pedido ainda" />
      ) : state.orders.length === 0 ? (
        <EmptyState
          title="Os pedidos que a IA fechar aparecem aqui"
          action={
            <div class="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={actions.onOpenMenu}>
                Abrir cardápio
              </Button>
              <Button variant="secondary" onClick={actions.onOpenAttendance}>
                Ajustar atendimento
              </Button>
            </div>
          }
        >
          Monte seu cardápio, defina os bairros de entrega e teste como cliente antes de ligar no
          WhatsApp.
        </EmptyState>
      ) : state.filter === 'active' ? (
        <div class="flex flex-col gap-4">
          {awaitingOrders.length > 0 && (
            <section
              data-orders-column="awaiting_payment"
              aria-label="Esperando pagamento"
              class="flex flex-col gap-3 rounded-xl border border-dashed border-pz-line p-3"
            >
              <header class="flex items-center justify-between px-1">
                <h2 class="m-0 text-sm font-semibold text-pz-muted">Esperando pagamento</h2>
                <span class="rounded-full bg-pz-soft px-2 py-0.5 text-xs font-semibold tabular-nums text-pz-muted">
                  {awaitingOrders.length}
                </span>
              </header>
              <div class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {awaitingOrders.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    busy={state.busyOrderId === order.id}
                    canSendLink={state.canSendPaymentLink}
                    viewOnly={state.viewOnly}
                    actions={actions}
                  />
                ))}
              </div>
            </section>
          )}
          <div class="grid gap-4 lg:grid-cols-3">
            {(
              [
                ['new', 'Novos', newOrders],
                ['preparing', 'Preparando', preparingOrders],
                ['out', 'Saiu / Pronto', outOrders],
              ] as const
            ).map(([colKey, colTitle, list]) => (
              <section
                key={colKey}
                data-orders-column={colKey}
                aria-label={colTitle}
                class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-soft/50 p-3"
              >
                <header class="flex items-center justify-between px-1">
                  <h2 class="m-0 text-sm font-semibold text-pz-ink">{colTitle}</h2>
                  <span class="rounded-full bg-pz-panel px-2 py-0.5 text-xs font-semibold tabular-nums text-pz-muted">
                    {list.length}
                  </span>
                </header>
                {list.length === 0 ? (
                  <p class="m-0 rounded-lg border border-dashed border-pz-line py-8 text-center text-xs text-pz-muted">
                    Nenhum pedido em {colTitle.toLowerCase()}.
                  </p>
                ) : (
                  list.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      busy={state.busyOrderId === order.id}
                      canSendLink={state.canSendPaymentLink}
                      viewOnly={state.viewOnly}
                      actions={actions}
                    />
                  ))
                )}
              </section>
            ))}
          </div>
        </div>
      ) : (
        <div class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {(state.filter === 'done' ? doneOrders : canceledOrders).length === 0 ? (
            <p class="col-span-full m-0 py-8 text-center text-sm text-pz-muted">
              {state.filter === 'done'
                ? 'Nenhum pedido entregue por aqui.'
                : 'Nenhum pedido cancelado por aqui.'}
            </p>
          ) : (
            (state.filter === 'done' ? doneOrders : canceledOrders).map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                busy={state.busyOrderId === order.id}
                canSendLink={false}
                viewOnly={state.viewOnly}
                actions={actions}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

export { orderStatusLabel };
