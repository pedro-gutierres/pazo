import { Badge, type BadgeTone, cx, PartialListNote } from '../components';
import { localDate } from './crm-shared';

export type AuditEntry = {
  contact_name: string | null;
  conversation_id: string;
  step_position: number;
  next_attempt_at: number;
  scheduled_for: number;
  updated_at: number;
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'canceled';
  last_error: string | null;
  cancel_reason: string | null;
  attempts: number;
};

export type FollowupAuditState = {
  upcoming: AuditEntry[];
  recent: AuditEntry[];
  /** Totais de cada lista; a tela traz só os 30 primeiros de cada. */
  upcomingTotal?: number;
  recentTotal?: number;
  error?: string;
};

const hint = 'm-0 text-[13px] text-pz-muted';

const outcomes: Record<AuditEntry['status'], { label: string; tone: BadgeTone }> = {
  pending: { label: 'Pendente', tone: 'neutral' },
  processing: { label: 'Processando', tone: 'ai' },
  sent: { label: 'Enviado', tone: 'success' },
  failed: { label: 'Falhou', tone: 'danger' },
  canceled: { label: 'Cancelado', tone: 'attention' },
};

export const auditReasons: Record<string, string> = {
  contact_replied: 'Contato respondeu',
  opt_out: 'Descadastro',
  ai_paused: 'IA pausada',
  followup_paused: 'Follow-up pausado',
  configuration_changed: 'Sequência alterada',
  module_disabled: 'Follow-up desligado',
  outside_24h_window: 'Fora da janela de envio',
  workspace_paused: 'Atendimento pausado',
  stage_ineligible: 'Estágio inelegível',
  delivery_uncertain: 'Envio sem confirmação',
  history_cleared: 'Histórico limpo',
  template_unavailable: 'Modelo aprovado indisponível',
  response_quota: 'Limite de respostas do plano atingido',
  workspace_response_quota: 'Limite de respostas deste negócio atingido',
  ai_unavailable: 'IA temporariamente indisponível',
  meta_131047: 'Janela de envio do WhatsApp encerrada',
  preparation_failed: 'Não foi possível preparar a mensagem',
  conversation_ineligible: 'Conversa inelegível',
  account_changed: 'Conta WhatsApp alterada',
};

function AuditList({
  title,
  entries,
  total = entries.length,
  rest,
}: {
  title: string;
  entries: AuditEntry[];
  total?: number;
  rest: string;
}) {
  return (
    <section class="flex flex-col gap-2">
      <h3 class="m-0 text-[13px] font-semibold text-pz-ink">{title}</h3>
      <PartialListNote shown={entries.length} total={total} rest={rest} />
      {!entries.length ? (
        <p class={hint}>Nenhum envio ainda.</p>
      ) : (
        <ul class="m-0 flex list-none flex-col divide-y divide-pz-line rounded-xl border border-pz-line p-0">
          {entries.map((entry, index) => {
            const due =
              entry.status === 'pending' || entry.status === 'processing'
                ? entry.next_attempt_at
                : entry.updated_at;
            const reason = entry.last_error || entry.cancel_reason;
            const outcome = outcomes[entry.status];
            return (
              <li key={entry.conversation_id + index} class="flex flex-col gap-1 px-3.5 py-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <strong class="text-sm font-semibold text-pz-ink">
                    {entry.contact_name || 'Contato'}
                  </strong>
                  <Badge tone={outcome.tone} marker>
                    {outcome.label}
                  </Badge>
                </div>
                <p class={cx(hint, 'tabular-nums')}>
                  {localDate(due)} · Passo {entry.step_position + 1} · {entry.attempts} tentativa(s)
                </p>
                {reason && <p class={hint}>{auditReasons[reason] ?? 'Motivo indisponível'}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Próximos disparos e últimas execuções da sequência. */
export function FollowupAudit({
  upcoming,
  recent,
  upcomingTotal,
  recentTotal,
  error,
}: FollowupAuditState) {
  if (error) return <p class="m-0 text-[13px] text-pz-danger">{error}</p>;
  return (
    <div class="grid gap-5 md:grid-cols-2">
      <AuditList
        title="Próximos disparos"
        entries={upcoming}
        total={upcomingTotal}
        rest="Os demais saem depois destes."
      />
      <AuditList
        title="Últimas execuções"
        entries={recent}
        total={recentTotal}
        rest="As mais antigas não aparecem aqui."
      />
    </div>
  );
}
