import { useEffect, useState } from 'preact/hooks';
import {
  defaultOrdersAttendance,
  type OrdersAttendanceConfig,
} from '../../../shared/orders-contract';
import { pz } from '../../../shared/pz-classes';
import { Button } from '../../components';
import { dashboardHref } from '../../core/dashboard-location';
import { showToast } from '../../core/feedback';
import { ordersApi } from './orders-api';

/** Como a IA anota pedidos; entrega, taxas e pagamento são do negócio e ficam em Configurações. */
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
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void ordersApi
      .getAttendance()
      .then((res) => {
        if (!alive) return;
        setConfig(res.attendance);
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
      const res = await ordersApi.saveAttendance({
        prep_time_minutes: config.prep_time_minutes,
        max_concurrent_orders: config.max_concurrent_orders,
        suggest_upsell: config.suggest_upsell,
        pre_order_enabled: config.pre_order_enabled,
        pre_order_min_hours: config.pre_order_min_hours,
        pre_order_deposit_percent: config.pre_order_deposit_percent,
      });
      setConfig(res.attendance);
      showToast('Preferências de pedidos prontas.', 'emerald');
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui salvar.');
    } finally {
      setSaving(false);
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

        <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
          <input
            type="checkbox"
            class={pz.checkbox}
            checked={config.suggest_upsell}
            onChange={(e) =>
              setConfig((prev) => ({ ...prev, suggest_upsell: e.currentTarget.checked }))
            }
          />
          Sugerir algo para acompanhar o pedido
        </label>

        <div class="grid gap-3 sm:grid-cols-2">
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

        <p class="m-0 text-[13px] text-pz-muted">
          Horário, entrega e pagamento ficam em{' '}
          <a
            href={dashboardHref('workspace-settings')}
            class="text-pz-ink underline underline-offset-4"
          >
            Configurações
          </a>
          .
        </p>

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
    </div>
  );
}
