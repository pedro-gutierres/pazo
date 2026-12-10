import type { PaymentItem } from '../../shared/online-payment-contract';
import type { SelectedOrderItemOption } from '../../shared/orders-contract';

interface OrderLine {
  name: string;
  quantity: number;
  unit_price_cents: number;
  options: SelectedOrderItemOption[];
  notes: string | null;
}

/** Sabores e adicionais escolhidos; sem nenhum, a observação do item. */
function lineDescription(line: OrderLine): string | null {
  const options = line.options
    .map((option) => (option.half ? `½ ${option.option_name}` : option.option_name))
    .filter(Boolean)
    .join(', ');
  return options || line.notes?.trim() || null;
}

/**
 * Itens do pedido para a cobrança online: cada produto com quantidade e preço unitário e a
 * entrega, quando houver. Somam o total do pedido; o sinal de uma encomenda não soma e vira um
 * item só no serviço de pagamento.
 */
export function orderPaymentItems(
  lines: OrderLine[],
  deliveryFeeCents: number,
  subjectName: string,
): PaymentItem[] {
  const items: PaymentItem[] = lines.map((line) => ({
    title: line.name,
    description: lineDescription(line),
    quantity: line.quantity,
    unitCents: line.unit_price_cents,
  }));
  if (deliveryFeeCents > 0)
    items.push({
      title: 'Entrega',
      description: subjectName,
      quantity: 1,
      unitCents: deliveryFeeCents,
    });
  return items;
}
