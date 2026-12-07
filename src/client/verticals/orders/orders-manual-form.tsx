import { useState } from 'preact/hooks';
import {
  formatBrlCents,
  type ManualOrderInput,
  type OrderDeliveryZone,
  type OrderPaymentMethod,
} from '../../../shared/orders-contract';
import { pz } from '../../../shared/pz-classes';
import { Button } from '../../components';

function parseReaisToCents(raw: string): number {
  const num = Number(raw.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : 0;
}

export function OrdersManualForm({
  zones,
  creating,
  onSubmit,
  onClose,
}: {
  zones: OrderDeliveryZone[];
  creating: boolean;
  onSubmit: (input: ManualOrderInput) => Promise<boolean>;
  onClose: () => void;
}) {
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [fulfillment, setFulfillment] = useState<'delivery' | 'pickup'>('delivery');
  const [zoneId, setZoneId] = useState(zones[0]?.id ?? '');
  const [address, setAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<OrderPaymentMethod>('pix');
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemQty, setItemQty] = useState('1');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');

  const handleSubmit = async (event: Event) => {
    event.preventDefault();
    if (!itemName.trim()) {
      setFormError('Informe o nome do item.');
      return;
    }
    if (fulfillment === 'delivery' && !address.trim()) {
      setFormError('Informe o endereço de entrega.');
      return;
    }
    setFormError('');
    const ok = await onSubmit({
      customer_name: customerName.trim() || null,
      customer_phone: customerPhone.trim() || null,
      fulfillment_type: fulfillment,
      delivery_zone_id: fulfillment === 'delivery' && zoneId ? zoneId : null,
      delivery_address_text: fulfillment === 'delivery' ? address.trim() : null,
      scheduled_for: null,
      payment_method: paymentMethod,
      change_for_cents: null,
      notes: notes.trim() || null,
      items: [
        {
          catalog_item_id: null,
          name: itemName.trim(),
          quantity: Math.max(1, parseInt(itemQty, 10) || 1),
          unit_price_cents: parseReaisToCents(itemPrice),
          options: [],
          notes: null,
        },
      ],
    });
    if (ok) onClose();
  };

  return (
    <form
      id="manualOrderForm"
      onSubmit={(e) => void handleSubmit(e)}
      class={`${pz.panel} flex flex-col gap-4 p-5`}
    >
      <div class="flex items-center justify-between gap-2">
        <h2 class="m-0 text-base font-semibold text-pz-ink">Anotar pedido</h2>
        <Button variant="ghost" onClick={onClose}>
          Fechar
        </Button>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class={pz.field}>
          Nome do cliente
          <input
            type="text"
            class={pz.control}
            value={customerName}
            onInput={(e) => setCustomerName(e.currentTarget.value)}
            placeholder="Ex.: Maria"
          />
        </label>
        <label class={pz.field}>
          Telefone
          <input
            type="text"
            class={pz.control}
            value={customerPhone}
            onInput={(e) => setCustomerPhone(e.currentTarget.value)}
            placeholder="(11) 99999-9999"
          />
        </label>
        <label class={pz.field}>
          Item
          <input
            type="text"
            class={pz.control}
            required
            value={itemName}
            onInput={(e) => setItemName(e.currentTarget.value)}
            placeholder="Ex.: Pizza Grande Calabresa"
          />
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class={pz.field}>
            Qtd
            <input
              type="number"
              min="1"
              class={pz.control}
              value={itemQty}
              onInput={(e) => setItemQty(e.currentTarget.value)}
            />
          </label>
          <label class={pz.field}>
            Preço (R$)
            <input
              type="text"
              inputMode="decimal"
              class={pz.control}
              value={itemPrice}
              onInput={(e) => setItemPrice(e.currentTarget.value)}
              placeholder="59,90"
            />
          </label>
        </div>
        <label class={pz.field}>
          Entrega ou retirada
          <select
            data-native=""
            class={pz.control}
            value={fulfillment}
            onChange={(e) => setFulfillment(e.currentTarget.value as 'delivery' | 'pickup')}
          >
            <option value="delivery">Entrega</option>
            <option value="pickup">Retirada no local</option>
          </select>
        </label>
        <label class={pz.field}>
          Pagamento
          <select
            data-native=""
            class={pz.control}
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.currentTarget.value as OrderPaymentMethod)}
          >
            <option value="pix">Pix</option>
            <option value="cash">Dinheiro na entrega</option>
            <option value="card_on_delivery">Cartão na entrega</option>
          </select>
        </label>
        {fulfillment === 'delivery' && zones.length > 0 && (
          <label class={pz.field}>
            Bairro / região
            <select
              data-native=""
              class={pz.control}
              value={zoneId}
              onChange={(e) => setZoneId(e.currentTarget.value)}
            >
              <option value="">Sem taxa</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name} ({formatBrlCents(z.fee_cents)})
                </option>
              ))}
            </select>
          </label>
        )}
        {fulfillment === 'delivery' && (
          <label class={pz.field}>
            Endereço
            <input
              type="text"
              class={pz.control}
              value={address}
              onInput={(e) => setAddress(e.currentTarget.value)}
              placeholder="Rua, número, bairro"
            />
          </label>
        )}
      </div>
      <label class={pz.field}>
        Observações
        <input
          type="text"
          class={pz.control}
          value={notes}
          onInput={(e) => setNotes(e.currentTarget.value)}
          placeholder="Sem cebola, tocar interfone..."
        />
      </label>
      {formError && (
        <p role="alert" class="m-0 text-sm text-pz-danger">
          {formError}
        </p>
      )}
      <div class="flex justify-end gap-2">
        <Button type="button" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="primary" disabled={creating}>
          {creating ? 'Anotando…' : 'Criar pedido'}
        </Button>
      </div>
    </form>
  );
}
