import { type ListedRule, ruleDescriptions } from '../../rules/contract';
import { channelNames } from '../../shared/dashboard-navigation';
import { html, renderHtml } from '../html';

export const table = document.getElementById('ruleTable');
export const list = document.getElementById('ruleList');
const status = document.getElementById('ruleStatus');
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });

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
        </th>
        <td role="cell">${ruleDescriptions[rule.objective_type].label}</td>
        <td role="cell"><div class="pazo-rule-channels">${
          rule.channels.length
            ? rule.channels.map(
                ({ channel, enabled }) =>
                  html`<span><strong>${channelNames[channel]}</strong> · IA ${enabled ? 'habilitada' : 'desabilitada'}</span>`,
              )
            : 'Sem canal vinculado'
        }</div></td>
      </tr>`,
    )}`,
  );
  table.hidden = !records.length;
  showDirectoryStatus(records.length ? '' : 'Nenhuma regra cadastrada.');
}
