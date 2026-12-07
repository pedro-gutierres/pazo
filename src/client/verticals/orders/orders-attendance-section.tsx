import { useEffect, useState } from 'preact/hooks';
import {
  defaultOrdersAttendance,
  formatBrlCents,
  type OrderDeliveryZone,
  type OrdersAttendanceConfig,
} from '../../../shared/orders-contract';
import { pz } from '../../../shared/pz-classes';
import { Button } from '../../components';
import { showToast } from '../../core/feedback';
import { ordersApi } from './orders-api';

function centsToInput(cents: number): string {
  return cents > 0 ? (cents / 100).toFixed(2).replace('.', ',') : '';
}

function inputToCents(raw: string): number {
  const num = Number(raw.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : 0;
}

/** Blocos curtos de configuração de Pedidos dentro da tela Atendimento (principal ou secundária). */
export function OrdersAttendanceSection({
  isSolo,
  isSecondary = false,
  onSaved,
}: {
  isSolo: boolean;
  isSecondary?: boolean;
  onSaved?: () => void;
}) {
  const [config, setConfig] = useState<OrdersAttendanceConfig>(defaultOrdersAttendance());
  const [zones, setZones] = useState<OrderDeliveryZone[]>([]);
  const [minOrderText, setMinOrderText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Novo bairro / região
  const [zoneName, setZoneName] = useState('');
  const [zoneFeeText, setZoneFeeText] = useState('');
  const [zoneMinutes, setZoneMinutes] = useState('40');
  const [zoneBusy, setZoneBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void ordersApi
      .getAttendance()
      .then((res) => {
        if (!alive) return;
        setConfig(res.attendance);
        setMinOrderText(centsToInput(res.attendance.min_order_cents));
        setZones(res.zones);
      })
      .catch((err) => {
        if (alive)
          setError(err instanceof Error ? err.message : 'Não consegui carregar os pedidos.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleSave = async (event: Event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        accepts_delivery: config.accepts_delivery,
        accepts_pickup: config.accepts_pickup,
        min_order_cents: inputToCents(minOrderText),
        prep_time_minutes: config.prep_time_minutes,
        order_hours: config.order_hours,
        accepts_cash_change: config.accepts_cash_change,
        accepts_pay_on_delivery: config.accepts_pay_on_delivery,
        pix_key: config.pix_key,
        pix_recipient_name: config.pix_recipient_name,
        max_concurrent_orders: config.max_concurrent_orders,
        suggest_upsell: config.suggest_upsell,
        pre_order_enabled: config.pre_order_enabled,
        pre_order_min_hours: config.pre_order_min_hours,
        pre_order_deposit_percent: config.pre_order_deposit_percent,
        allow_catalog_actions: config.allow_catalog_actions,
      };
      const res = await ordersApi.saveAttendance(payload);
      setConfig(res.attendance);
      showToast('Preferências de pedidos prontas.', 'emerald');
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui salvar.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddZone = async () => {
    if (!zoneName.trim() || zoneBusy) return;
    setZoneBusy(true);
    setError('');
    try {
      const { zone } = await ordersApi.createZone({
        name: zoneName.trim(),
        fee_cents: inputToCents(zoneFeeText),
        estimated_minutes: Math.max(5, parseInt(zoneMinutes, 10) || 40),
        active: true,
      });
      setZones((prev) => [...prev, zone]);
      setZoneName('');
      setZoneFeeText('');
      showToast('Bairro adicionado.', 'emerald');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui adicionar o bairro.');
    } finally {
      setZoneBusy(false);
    }
  };

  const handleDeleteZone = async (zoneId: string) => {
    setZoneBusy(true);
    try {
      await ordersApi.deleteZone(zoneId);
      setZones((prev) => prev.filter((z) => z.id !== zoneId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui remover o bairro.');
    } finally {
      setZoneBusy(false);
    }
  };

  if (loading) {
    return (
      <section class={`${pz.panel} p-5`}>
        <p class="m-0 text-sm text-pz-muted">Carregando preferências de pedidos…</p>
      </section>
    );
  }

  return (
    <div id="ordersAttendanceConfig" class="flex flex-col gap-4">
      <form
        onSubmit={(e) => void handleSave(e)}
        class={`${pz.panel} flex flex-col gap-4 p-5`}
        aria-label="Como a IA anota pedidos"
      >
        <h3 class="m-0 text-base font-semibold text-pz-ink">
          {isSecondary ? 'Pedidos · Como a IA anota' : 'Como a IA anota seus pedidos?'}
        </h3>

        <div class="flex flex-wrap gap-5">
          <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input
              type="checkbox"
              class={pz.checkbox}
              checked={config.accepts_delivery}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, accepts_delivery: e.currentTarget.checked }))
              }
            />
            Faz entrega
          </label>
          <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input
              type="checkbox"
              class={pz.checkbox}
              checked={config.accepts_pickup}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, accepts_pickup: e.currentTarget.checked }))
              }
            />
            Aceita retirada no local
          </label>
          <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input
              type="checkbox"
              class={pz.checkbox}
              checked={config.suggest_upsell}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, suggest_upsell: e.currentTarget.checked }))
              }
            />
            Sugerir bebida ou acompanhamento
          </label>
        </div>

        <div class="grid gap-3 sm:grid-cols-3">
          <label class={pz.field}>
            Horário de pedidos
            <input
              id="ordersHoursInput"
              type="text"
              class={pz.control}
              value={config.order_hours}
              onInput={(e) =>
                setConfig((prev) => ({ ...prev, order_hours: e.currentTarget.value }))
              }
              placeholder="Ex.: Ter a Dom, 18h às 23h"
            />
          </label>
          <label class={pz.field}>
            Tempo médio de preparo (min)
            <input
              id="ordersPrepTimeInput"
              type="number"
              min="5"
              max="1440"
              class={pz.control}
              value={config.prep_time_minutes}
              onInput={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  prep_time_minutes: Math.max(5, parseInt(e.currentTarget.value, 10) || 40),
                }))
              }
            />
          </label>
          <label class={pz.field}>
            Pedido mínimo (R$)
            <input
              id="ordersMinOrderInput"
              type="text"
              inputMode="decimal"
              class={pz.control}
              value={minOrderText}
              onInput={(e) => setMinOrderText(e.currentTarget.value)}
              placeholder="0,00"
            />
          </label>
        </div>

        {isSolo && (
          <label class={`${pz.field} max-w-xs`}>
            Limite de pedidos ao mesmo tempo
            <input
              id="ordersMaxConcurrentInput"
              type="number"
              min="1"
              max="500"
              class={pz.control}
              value={config.max_concurrent_orders ?? ''}
              onInput={(e) => {
                const raw = e.currentTarget.value.trim();
                setConfig((prev) => ({
                  ...prev,
                  max_concurrent_orders: raw ? Math.max(1, parseInt(raw, 10) || 1) : null,
                }));
              }}
              placeholder="Sem limite"
            />
          </label>
        )}

        <div class="border-t border-pz-line pt-4">
          <h4 class="m-0 mb-3 text-sm font-semibold text-pz-ink">Como o cliente paga?</h4>
          <div class="mb-3 flex flex-wrap gap-5">
            <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
              <input
                type="checkbox"
                class={pz.checkbox}
                checked={config.accepts_pay_on_delivery}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    accepts_pay_on_delivery: e.currentTarget.checked,
                  }))
                }
              />
              Aceita pagar na entrega (cartão ou dinheiro)
            </label>
            <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
              <input
                type="checkbox"
                class={pz.checkbox}
                checked={config.accepts_cash_change}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, accepts_cash_change: e.currentTarget.checked }))
                }
              />
              Perguntar se precisa de troco
            </label>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class={pz.field}>
              Chave Pix
              <input
                id="ordersPixKeyInput"
                type="text"
                class={pz.control}
                value={config.pix_key}
                onInput={(e) => setConfig((prev) => ({ ...prev, pix_key: e.currentTarget.value }))}
                placeholder="CPF, CNPJ, celular, e-mail ou chave aleatória"
              />
            </label>
            <label class={pz.field}>
              Nome que aparece no Pix
              <input
                id="ordersPixRecipientInput"
                type="text"
                class={pz.control}
                value={config.pix_recipient_name}
                onInput={(e) =>
                  setConfig((prev) => ({ ...prev, pix_recipient_name: e.currentTarget.value }))
                }
                placeholder="Usado para conferir comprovantes"
              />
            </label>
          </div>
        </div>

        <div class="border-t border-pz-line pt-4">
          <label class="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-pz-ink">
            <input
              type="checkbox"
              class={pz.checkbox}
              checked={config.pre_order_enabled}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, pre_order_enabled: e.currentTarget.checked }))
              }
            />
            Aceita encomendas com data marcada
          </label>
          {config.pre_order_enabled && (
            <div class="mt-3 grid gap-3 sm:grid-cols-2">
              <label class={pz.field}>
                Antecedência mínima (horas)
                <input
                  type="number"
                  min="0"
                  max="720"
                  class={pz.control}
                  value={config.pre_order_min_hours}
                  onInput={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      pre_order_min_hours: Math.max(0, parseInt(e.currentTarget.value, 10) || 0),
                    }))
                  }
                />
              </label>
              <label class={pz.field}>
                Sinal para confirmar (%)
                <input
                  type="number"
                  min="0"
                  max="100"
                  class={pz.control}
                  value={config.pre_order_deposit_percent}
                  onInput={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      pre_order_deposit_percent: Math.min(
                        100,
                        Math.max(0, parseInt(e.currentTarget.value, 10) || 0),
                      ),
                    }))
                  }
                />
              </label>
            </div>
          )}
        </div>

        {error && (
          <p role="alert" class="m-0 text-sm text-pz-danger">
            {error}
          </p>
        )}

        <div class="flex justify-end">
          <Button id="btnSaveOrdersAttendance" type="submit" variant="primary" disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar preferências'}
          </Button>
        </div>
      </form>

      {config.accepts_delivery && (
        <section
          id="ordersDeliveryZonesCard"
          aria-label="Onde você entrega?"
          class={`${pz.panel} flex flex-col gap-3 p-5`}
        >
          <h3 class="m-0 text-base font-semibold text-pz-ink">Onde você entrega?</h3>
          {zones.length > 0 && (
            <ul class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
              {zones.map((zone) => (
                <li
                  key={zone.id}
                  data-zone-id={zone.id}
                  class="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <div>
                    <strong class="text-pz-ink">{zone.name}</strong>
                    <span class="ml-2 text-xs text-pz-muted">
                      {zone.fee_cents > 0 ? formatBrlCents(zone.fee_cents) : 'Entrega grátis'} ·{' '}
                      {zone.estimated_minutes} min
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    class="text-pz-danger"
                    disabled={zoneBusy}
                    onClick={() => void handleDeleteZone(zone.id)}
                  >
                    Remover
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div class="grid gap-2 sm:grid-cols-[1fr_7rem_6rem_auto]">
            <input
              id="newZoneNameInput"
              type="text"
              class={pz.control}
              placeholder="Bairro ou raio (ex.: Centro)"
              value={zoneName}
              onInput={(e) => setZoneName(e.currentTarget.value)}
            />
            <input
              id="newZoneFeeInput"
              type="text"
              inputMode="decimal"
              class={pz.control}
              placeholder="Taxa R$"
              value={zoneFeeText}
              onInput={(e) => setZoneFeeText(e.currentTarget.value)}
            />
            <input
              id="newZoneMinutesInput"
              type="number"
              min="5"
              max="720"
              class={pz.control}
              placeholder="Min"
              value={zoneMinutes}
              onInput={(e) => setZoneMinutes(e.currentTarget.value)}
            />
            <Button
              id="btnAddDeliveryZone"
              type="button"
              variant="secondary"
              disabled={zoneBusy || !zoneName.trim()}
              onClick={() => void handleAddZone()}
            >
              Adicionar
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
