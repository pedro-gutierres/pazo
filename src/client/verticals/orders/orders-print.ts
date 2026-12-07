import {
  formatBrlCents,
  orderPaymentMethodLabel,
  type OrderRecord,
} from '../../../shared/orders-contract';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function buildOrderPrintHtml(order: OrderRecord, businessName: string): string {
  const itemsHtml = order.items
    .map((item) => {
      const opts = item.options
        .map(
          (opt) =>
            `<div class="opt">• ${escapeHtml(opt.half ? `½ ${opt.option_name}` : opt.option_name)}${opt.price_cents > 0 ? ` (${formatBrlCents(opt.price_cents)})` : ''}</div>`,
        )
        .join('');
      const note = item.notes ? `<div class="note">Obs: ${escapeHtml(item.notes)}</div>` : '';
      return `<div class="item"><div class="row"><strong>${item.quantity}x ${escapeHtml(item.name)}</strong><span>${formatBrlCents(item.total_cents)}</span></div>${opts}${note}</div>`;
    })
    .join('');

  const fulfillment =
    order.fulfillment_type === 'delivery'
      ? `<div><strong>Entrega${order.delivery_zone_name ? ` · ${escapeHtml(order.delivery_zone_name)}` : ''}</strong></div><div>${escapeHtml(order.delivery_address_text || 'Endereço não informado')}</div>`
      : '<div><strong>Retirada no local</strong></div>';

  const change =
    order.payment_method === 'cash' &&
    order.change_for_cents &&
    order.change_for_cents > order.total_cents
      ? `<div>Troco para ${formatBrlCents(order.change_for_cents)} (levar ${formatBrlCents(order.change_for_cents - order.total_cents)})</div>`
      : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Pedido #${order.order_number}</title>
<style>
  @page { margin: 6mm; }
  body { font-family: ui-monospace, monospace; font-size: 12px; width: 76mm; margin: 0 auto; color: #000; }
  h1 { font-size: 16px; margin: 0 0 4px; text-align: center; }
  .center { text-align: center; }
  .sep { border-top: 1px dashed #000; margin: 8px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .item { margin-bottom: 6px; }
  .opt, .note { padding-left: 10px; font-size: 11px; }
  .total { font-size: 15px; font-weight: bold; }
</style>
</head>
<body>
  <h1>${escapeHtml(businessName || 'Pedido')}</h1>
  <div class="center"><strong>PEDIDO #${order.order_number}</strong></div>
  <div class="center">${escapeHtml(order.created_at.replace('T', ' ').slice(0, 16))}</div>
  ${order.scheduled_for ? `<div class="center"><strong>Agendado: ${escapeHtml(order.scheduled_for)}</strong></div>` : ''}
  <div class="sep"></div>
  <div><strong>Cliente:</strong> ${escapeHtml(order.customer_name || 'Não informado')}</div>
  ${order.customer_phone ? `<div><strong>Telefone:</strong> ${escapeHtml(order.customer_phone)}</div>` : ''}
  ${fulfillment}
  <div class="sep"></div>
  ${itemsHtml}
  <div class="sep"></div>
  <div class="row"><span>Subtotal</span><span>${formatBrlCents(order.subtotal_cents)}</span></div>
  ${order.delivery_fee_cents > 0 ? `<div class="row"><span>Entrega</span><span>${formatBrlCents(order.delivery_fee_cents)}</span></div>` : ''}
  <div class="row total"><span>TOTAL</span><span>${formatBrlCents(order.total_cents)}</span></div>
  <div class="sep"></div>
  <div><strong>Pagamento:</strong> ${escapeHtml(orderPaymentMethodLabel(order.payment_method))}</div>
  ${change}
  ${order.notes ? `<div class="sep"></div><div><strong>Observações:</strong> ${escapeHtml(order.notes)}</div>` : ''}
</body>
</html>`;
}

export function printOrderTicket(order: OrderRecord, businessName: string): void {
  if (typeof window === 'undefined') return;
  const popup = window.open('', '_blank', 'width=360,height=640');
  if (!popup) return;
  popup.document.write(buildOrderPrintHtml(order, businessName));
  popup.document.close();
  popup.focus();
  popup.print();
}
