import { useEffect, useState } from 'preact/hooks';
import {
  formatBrlCents,
  type OptionPricingRule,
  type OrderOptionGroup,
} from '../../../shared/orders-contract';
import { pz } from '../../../shared/pz-classes';
import { Button } from '../../components';
import { showToast } from '../../core/feedback';
import { ordersApi } from './orders-api';

interface DraftOption {
  id?: string;
  name: string;
  priceText: string;
  available: boolean;
}

function centsToReaisInput(cents: number): string {
  if (!cents) return '';
  return (cents / 100).toFixed(2).replace('.', ',');
}

function reaisInputToCents(raw: string): number {
  const value = Number(raw.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : 0;
}

/** Editor de grupos de opções (tamanhos, sabores, meio a meio, bordas, adicionais) para itens do cardápio. */
export function OrdersOptionsEditor({ catalogItemId }: { catalogItemId: string }) {
  const [groups, setGroups] = useState<OrderOptionGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [openForm, setOpenForm] = useState(false);
  const [name, setName] = useState('');
  const [minSelect, setMinSelect] = useState('0');
  const [maxSelect, setMaxSelect] = useState('1');
  const [allowHalf, setAllowHalf] = useState(false);
  const [pricingRule, setPricingRule] = useState<OptionPricingRule>('sum');
  const [options, setOptions] = useState<DraftOption[]>([
    { name: '', priceText: '', available: true },
  ]);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await ordersApi.listOptionGroups(catalogItemId);
      setGroups(res.groups);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui carregar as opções.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [catalogItemId]);

  const startNew = () => {
    setEditingId(null);
    setName('');
    setMinSelect('0');
    setMaxSelect('1');
    setAllowHalf(false);
    setPricingRule('sum');
    setOptions([{ name: '', priceText: '', available: true }]);
    setOpenForm(true);
    setError('');
  };

  const startEdit = (group: OrderOptionGroup) => {
    setEditingId(group.id);
    setName(group.name);
    setMinSelect(String(group.min_select));
    setMaxSelect(String(group.max_select));
    setAllowHalf(group.allow_half_and_half);
    setPricingRule(group.pricing_rule);
    setOptions(
      group.options.map((opt) => ({
        id: opt.id,
        name: opt.name,
        priceText: centsToReaisInput(opt.price_cents),
        available: opt.available,
      })),
    );
    setOpenForm(true);
    setError('');
  };

  const handleSave = async (event: Event) => {
    event.preventDefault();
    const validOptions = options
      .map((opt) => ({
        ...(opt.id ? { id: opt.id } : {}),
        name: opt.name.trim(),
        price_cents: reaisInputToCents(opt.priceText),
        available: opt.available,
      }))
      .filter((opt) => opt.name.length > 0);
    if (!name.trim() || !validOptions.length) {
      setError('Informe o nome do grupo e pelo menos uma opção.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        catalog_item_id: catalogItemId,
        name: name.trim(),
        min_select: Math.max(0, parseInt(minSelect, 10) || 0),
        max_select: Math.max(1, parseInt(maxSelect, 10) || 1),
        allow_half_and_half: allowHalf,
        pricing_rule: pricingRule,
        options: validOptions,
      };
      if (editingId) {
        await ordersApi.updateOptionGroup(editingId, payload);
      } else {
        await ordersApi.createOptionGroup(payload);
      }
      setOpenForm(false);
      await load();
      showToast('Opções atualizadas.', 'emerald');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui salvar o grupo.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (groupId: string) => {
    setSaving(true);
    try {
      await ordersApi.deleteOptionGroup(groupId);
      setGroups((prev) => prev.filter((g) => g.id !== groupId));
      showToast('Grupo removido.', 'emerald');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui remover o grupo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      id="ordersOptionsEditor"
      aria-label="Opções e adicionais do item"
      class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-soft/40 p-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="m-0 text-sm font-semibold text-pz-ink">Opções e adicionais</h3>
          <p class="m-0 mt-0.5 text-xs text-pz-muted">
            Tamanhos, sabores (com meio a meio), bordas ou adicionais que o cliente escolhe.
          </p>
        </div>
        {!openForm && (
          <Button id="btnAddOptionGroup" variant="secondary" onClick={startNew}>
            Adicionar grupo
          </Button>
        )}
      </div>

      {error && (
        <p role="alert" class="m-0 text-xs text-pz-danger">
          {error}
        </p>
      )}

      {loading ? (
        <p class="m-0 text-xs text-pz-muted">Carregando opções…</p>
      ) : (
        groups.length > 0 && (
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            {groups.map((group) => (
              <li
                key={group.id}
                data-option-group-id={group.id}
                class="flex flex-col gap-2 rounded-lg border border-pz-line bg-pz-panel p-3"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong class="text-sm text-pz-ink">{group.name}</strong>
                    <span class="ml-2 text-xs text-pz-muted">
                      {group.min_select === 0
                        ? `Opcional · até ${group.max_select}`
                        : group.min_select === group.max_select
                          ? `Escolha ${group.min_select}`
                          : `De ${group.min_select} a ${group.max_select}`}
                      {group.allow_half_and_half ? ' · Aceita meio a meio' : ''}
                    </span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <Button variant="ghost" disabled={saving} onClick={() => startEdit(group)}>
                      Editar
                    </Button>
                    <Button
                      variant="ghost"
                      class="text-pz-danger"
                      disabled={saving}
                      onClick={() => void handleDelete(group.id)}
                    >
                      Remover
                    </Button>
                  </div>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  {group.options.map((opt) => (
                    <span
                      key={opt.id}
                      class="rounded-md border border-pz-line bg-pz-soft px-2 py-0.5 text-xs text-pz-ink"
                    >
                      {opt.name}
                      {opt.price_cents > 0 ? ` · ${formatBrlCents(opt.price_cents)}` : ''}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )
      )}

      {openForm && (
        <form
          id="optionGroupForm"
          onSubmit={(e) => void handleSave(e)}
          class="flex flex-col gap-3 rounded-lg border border-pz-line bg-pz-panel p-4"
        >
          <div class="grid gap-3 sm:grid-cols-3">
            <label class={pz.field}>
              Nome do grupo
              <input
                type="text"
                class={pz.control}
                value={name}
                onInput={(e) => setName(e.currentTarget.value)}
                placeholder="Ex.: Sabores, Borda, Adicionais"
                required
              />
            </label>
            <label class={pz.field}>
              Mínimo de escolhas
              <input
                type="number"
                min="0"
                max="20"
                class={pz.control}
                value={minSelect}
                onInput={(e) => setMinSelect(e.currentTarget.value)}
              />
            </label>
            <label class={pz.field}>
              Máximo de escolhas
              <input
                type="number"
                min="1"
                max="20"
                class={pz.control}
                value={maxSelect}
                onInput={(e) => setMaxSelect(e.currentTarget.value)}
              />
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-4">
            <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
              <input
                type="checkbox"
                class={pz.checkbox}
                checked={allowHalf}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setAllowHalf(checked);
                  if (checked && (parseInt(maxSelect, 10) || 1) < 2) setMaxSelect('2');
                  if (checked && pricingRule === 'sum') setPricingRule('max');
                }}
              />
              Aceitar meio a meio
            </label>
            <label class="inline-flex items-center gap-2 text-sm text-pz-ink">
              Como cobrar:
              <select
                data-native=""
                class={pz.control}
                value={pricingRule}
                onChange={(e) => setPricingRule(e.currentTarget.value as OptionPricingRule)}
              >
                <option value="sum">Somar opções</option>
                <option value="max">Cobrar o maior valor</option>
                <option value="average">Cobrar a média</option>
              </select>
            </label>
          </div>

          <div class="flex flex-col gap-2">
            <span class="text-xs font-medium text-pz-muted">Opções deste grupo</span>
            {options.map((opt, idx) => (
              <div key={idx} class="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  class={`${pz.control} flex-1`}
                  placeholder="Ex.: Calabresa, Catupiry..."
                  value={opt.name}
                  onInput={(e) => {
                    const val = e.currentTarget.value;
                    setOptions((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, name: val } : item)),
                    );
                  }}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  class={`${pz.control} w-28`}
                  placeholder="R$ 0,00"
                  value={opt.priceText}
                  onInput={(e) => {
                    const val = e.currentTarget.value;
                    setOptions((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, priceText: val } : item)),
                    );
                  }}
                />
                {options.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    Tirar
                  </Button>
                )}
              </div>
            ))}
            <div>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setOptions((prev) => [...prev, { name: '', priceText: '', available: true }])
                }
              >
                + Adicionar opção
              </Button>
            </div>
          </div>

          <div class="flex justify-end gap-2">
            <Button type="button" onClick={() => setOpenForm(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Salvando…' : 'Salvar grupo'}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
