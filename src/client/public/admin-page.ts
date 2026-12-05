import { errorMessage, getInput } from '../ui/dom';
import type { DeadLetterOccurrence } from '../../channels/core/dead-letter-contract';

interface AdminTenantOverview {
  owner_name?: string | null;
  owner_email?: string | null;
  name: string;
  is_test?: number;
  test_label?: string | null;
  commercial_status?: string | null;
  whatsapp_configured?: boolean;
  training_complete?: boolean;
  modules?: { agenda?: boolean };
  schedule_mode?: string | null;
  appointments_count: number;
  created_at: string;
}

interface AdminOverviewResponse {
  tenants: AdminTenantOverview[];
  stats: Record<string, number>;
  dead_letters: DeadLetterOccurrence[];
}

(() => {
  let overview: AdminOverviewResponse = { tenants: [], stats: {}, dead_letters: [] };
  const defaultStage = 'Conta gratuita';
  const stages: Record<string, string> = {
    active: 'Assinante ativo',
    ended: 'Assinatura encerrada',
    free: defaultStage,
  };
  const queueJobs: Record<DeadLetterOccurrence['job_kind'], string> = {
    inbound: 'Mensagem recebida',
    reply: 'Resposta automática',
    import: 'Importação do WhatsApp',
    unknown: 'Tarefa não identificada',
  };
  const occurrenceTime = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  });

  function renderDeadLetters(occurrences: DeadLetterOccurrence[]) {
    const list = document.getElementById('adminDeadLetters');
    if (!list) return;
    list.replaceChildren();
    if (!occurrences.length) {
      const empty = document.createElement('li');
      empty.textContent = 'Nenhuma falha registrada nos últimos 30 dias.';
      list.append(empty);
      return;
    }
    for (const item of occurrences) {
      const row = document.createElement('li');
      const channel =
        item.channel === 'whatsapp'
          ? 'WhatsApp'
          : item.channel === 'instagram'
            ? 'Instagram'
            : 'Canal não identificado';
      row.textContent = `${occurrenceTime.format(item.created_at)} · ${channel} · ${queueJobs[item.job_kind]} · ${item.queue_name}`;
      list.append(row);
    }
  }

  function cell(row: HTMLTableRowElement, text: string | number) {
    const td = document.createElement('td');
    td.textContent = String(text);
    td.className = 'border-b border-pz-line px-4 py-3 align-top text-pz-ink';
    row.append(td);
    return td;
  }

  function render() {
    const body = document.getElementById('registrations');
    if (!body) return;
    body.replaceChildren();
    const query = (getInput('search')?.value || '').toLocaleLowerCase('pt-BR');
    for (const t of overview.tenants) {
      const stage = stages[t.commercial_status || ''] ?? defaultStage;
      if (
        ![t.owner_name, t.owner_email, t.name, stage, t.test_label]
          .join(' ')
          .toLocaleLowerCase('pt-BR')
          .includes(query)
      ) {
        continue;
      }
      const row = document.createElement('tr');
      cell(row, (t.owner_name || 'Titular não identificado') + ' · ' + (t.owner_email || ''));
      const operation = cell(row, t.name);
      if (t.is_test === 1) {
        const badge = document.createElement('p');
        badge.className =
          'm-0 mt-1 inline-flex rounded bg-pz-attention-soft px-2 py-0.5 text-xs font-medium text-pz-attention';
        badge.textContent = t.test_label || 'Conta de Teste';
        operation.append(badge);
      }
      cell(row, stage);
      cell(
        row,
        'WhatsApp: ' +
          (t.whatsapp_configured ? 'Conectado' : 'Pendente') +
          ' · Treinamento: ' +
          (t.training_complete ? 'Completo' : 'Pendente') +
          ' · Agenda: ' +
          (t.modules?.agenda ? t.schedule_mode || 'Não definida' : 'Desativada'),
      );
      cell(row, t.appointments_count);
      cell(row, new Date(t.created_at).toLocaleDateString('pt-BR'));
      body.append(row);
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo' },
    });
    window.location.href = '/login';
  }

  function init() {
    document.getElementById('adminLogoutBtn')?.addEventListener('click', () => {
      void logout();
    });
    getInput('search')?.addEventListener('input', render);

    fetch('/api/admin/overview')
      .then(async (response) => {
        if (!response.ok) throw new Error('Não foi possível consultar os indicadores.');
        return (await response.json()) as AdminOverviewResponse;
      })
      .then((data) => {
        overview = data;
        const statsEl = document.getElementById('stats');
        const entries: Array<[string, string]> = [
          ['Total de Contas', 'tenants_total'],
          ['Em Preparação', 'preparing'],
          ['Assinantes Ativos', 'active'],
          ['WhatsApps Conectados', 'tenants_whatsapp_connected'],
          ['Falhas em filas nas últimas 24 h', 'dlq_24h'],
          ['Falhas em filas nos últimos 7 dias', 'dlq_7d'],
        ];
        if (statsEl) {
          statsEl.replaceChildren();
          for (const [label, key] of entries) {
            const card = document.createElement('p');
            card.className =
              'm-0 rounded-xl border border-pz-line bg-pz-panel p-4 text-sm font-medium';
            card.textContent = label + ': ' + (overview.stats[key] ?? 0);
            statsEl.append(card);
          }
        }
        const statusEl = document.getElementById('adminStatus');
        if (statusEl) {
          statusEl.textContent =
            'Dados atualizados. Contas de teste estão identificadas na tabela.';
        }
        renderDeadLetters(data.dead_letters);
        render();
      })
      .catch((error: unknown) => {
        const statusEl = document.getElementById('adminStatus');
        if (statusEl) {
          statusEl.textContent = errorMessage(error, 'Não foi possível consultar os indicadores.');
        }
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
