import { useEffect, useState } from 'preact/hooks';
import {
  defaultQuotesAttendance,
  type QuotesAttendanceConfig,
} from '../../../shared/quotes-contract';
import { pz } from '../../../shared/pz-classes';
import { Button } from '../../components';
import { showToast } from '../../core/feedback';
import { quotesApi } from './quotes-api';

/** Ajustes de Orçamentos dentro do Atendimento: validade, condições, sinal e lembrete. */
export function QuotesAttendanceSection({ onSaved }: { onSaved?: () => void }) {
  const [config, setConfig] = useState<QuotesAttendanceConfig>(defaultQuotesAttendance());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<QuotesAttendanceConfig>) =>
    setConfig((current) => ({ ...current, ...patch }));

  useEffect(() => {
    let alive = true;
    void quotesApi
      .getAttendance()
      .then((res) => alive && setConfig(res.attendance))
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : 'Não consegui carregar.');
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const save = async (event: Event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { attendance } = await quotesApi.saveAttendance({
        validity_days: config.validity_days,
        conditions: config.conditions,
        deposit_percent: config.deposit_percent,
        pix_key: config.pix_key,
        pix_recipient_name: config.pix_recipient_name,
        follow_up: config.follow_up,
      });
      setConfig(attendance);
      showToast('Pronto.', 'emerald');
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
        <p class="m-0 text-sm text-pz-muted">Carregando…</p>
      </section>
    );
  }

  return (
    <form
      id="quotesAttendanceConfig"
      onSubmit={(event) => void save(event)}
      class={`${pz.panel} flex flex-col gap-4 p-5`}
      aria-label="Como funcionam seus orçamentos"
    >
      <h3 class="m-0 text-base font-semibold text-pz-ink">Como funcionam seus orçamentos?</h3>

      <div class="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <label class={pz.field}>
          Vale por (dias)
          <input
            id="quotesValidityInput"
            type="number"
            min="1"
            max="90"
            class={pz.control}
            value={config.validity_days}
            onInput={(event) =>
              set({
                validity_days: Math.min(
                  90,
                  Math.max(1, parseInt(event.currentTarget.value, 10) || 7),
                ),
              })
            }
          />
        </label>
        <label class={pz.field}>
          Condições que vão junto
          <input
            id="quotesConditionsInput"
            type="text"
            maxLength={500}
            class={pz.control}
            value={config.conditions}
            onInput={(event) => set({ conditions: event.currentTarget.value })}
            placeholder="Ex.: parcelo em até 3x no cartão"
          />
        </label>
      </div>

      <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
        <input
          id="quotesFollowUpInput"
          type="checkbox"
          class={pz.checkbox}
          checked={config.follow_up}
          onChange={(event) => set({ follow_up: event.currentTarget.checked })}
        />
        Se o cliente não responder, lembrar uma vez no dia seguinte
      </label>

      <div class="flex flex-col gap-3 border-t border-pz-line pt-4">
        <h4 class="m-0 text-sm font-semibold text-pz-ink">Pede sinal para reservar?</h4>
        <div class="grid gap-3 sm:grid-cols-[10rem_1fr_1fr]">
          <label class={pz.field}>
            Sinal (%)
            <input
              id="quotesDepositInput"
              type="number"
              min="0"
              max="100"
              class={pz.control}
              value={config.deposit_percent}
              onInput={(event) =>
                set({
                  deposit_percent: Math.min(
                    100,
                    Math.max(0, parseInt(event.currentTarget.value, 10) || 0),
                  ),
                })
              }
            />
          </label>
          <label class={pz.field}>
            Chave Pix
            <input
              id="quotesPixKeyInput"
              type="text"
              maxLength={140}
              class={pz.control}
              value={config.pix_key}
              onInput={(event) => set({ pix_key: event.currentTarget.value })}
              placeholder="CPF, CNPJ, celular, e-mail ou chave aleatória"
            />
          </label>
          <label class={pz.field}>
            Nome que aparece no Pix
            <input
              id="quotesPixNameInput"
              type="text"
              maxLength={160}
              class={pz.control}
              value={config.pix_recipient_name}
              onInput={(event) => set({ pix_recipient_name: event.currentTarget.value })}
            />
          </label>
        </div>
        <p class="m-0 text-xs text-pz-muted">
          Com 0%, o cliente aprova e você combina o pagamento direto com ele.
        </p>
      </div>

      {error && (
        <p role="alert" class="m-0 text-sm text-pz-danger">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" variant="primary" disabled={saving}>
          Salvar
        </Button>
      </div>
    </form>
  );
}
