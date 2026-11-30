import { type ListedRule, ruleDescriptions } from '../../rules/contract';
import { channelNames } from '../../shared/dashboard-navigation';
import { html, renderHtml } from '../html';

export const table = document.getElementById('ruleTable');
export const list = document.getElementById('ruleList');
const status = document.getElementById('ruleStatus');
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });
const ruleDateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function updatedLabel(value?: string) {
  if (!value) return '—';
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T'));
  return Number.isFinite(date.getTime()) ? ruleDateFormat.format(date) : '—';
}

export function showDirectoryStatus(message: string) {
  status.textContent = message;
  status.hidden = !message;
}

export function renderList(records: ListedRule[]) {
  const sorted = [...records].sort((a, b) => collator.compare(a.name, b.name));
  renderHtml(
    list,
    html`${sorted.map(
      (rule) => html`<tr role="row">
        <th scope="row" role="rowheader">
          <button class="pazo-rule-name" type="button" data-rule-id="${rule.id}">${rule.name}</button>
          <button
            class="pazo-text-button pazo-rule-duplicate"
            type="button"
            data-duplicate-rule-id="${rule.id}"
          >
            Duplicar
          </button>
        </th>
        <td role="cell">${ruleDescriptions[rule.objective_type].label}</td>
        <td role="cell"><div class="pazo-rule-channels">${
          rule.channels.length
            ? rule.channels.map(
                ({ channel, enabled, allow_catalog_actions }) =>
                  html`<span><strong>${channelNames[channel]}</strong> · IA ${enabled ? 'habilitada' : 'desabilitada'}${
                    allow_catalog_actions
                      ? html` <em class="pazo-rule-badge">ações fora da regra</em>`
                      : ''
                  }</span>`,
              )
            : 'Sem canal vinculado'
        }</div></td>
        <td role="cell">${updatedLabel(rule.updated_at)}</td>
      </tr>`,
    )}`,
  );
  table.hidden = !records.length;
  showDirectoryStatus(records.length ? '' : 'Nenhuma regra cadastrada.');
}
