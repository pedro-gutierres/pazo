import { apiFetch } from '../core/fetch';
import { currentAccess, currentUser } from '../core/state';
import { h, render } from 'preact';
import { useState } from 'preact/hooks';
import { Button, PartialListNote } from '../components';
import { agendaHooks } from '../core/agenda-hooks';

export type PendingAttendance = {
  id: number;
  name: string;
  service: string;
  scheduled_at: string;
  professional: string | null;
  value_cents: number | null;
  free: boolean;
  has_conversation: boolean;
};

export type AttendanceLists = {
  to_confirm: PendingAttendance[];
  to_confirm_total: number;
  to_receive: PendingAttendance[];
  to_receive_total: number;
};
const noAttendance: AttendanceLists = {
  to_confirm: [],
  to_confirm_total: 0,
  to_receive: [],
  to_receive_total: 0,
};
export type AttendanceOutcome = 'paid' | 'unpaid' | 'done' | 'no_show' | 'received';
type Answer = (item: PendingAttendance, outcome: AttendanceOutcome, value?: number) => void;

function localDate(offsetDays = 0) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    Date.now() - offsetDays * 86_400_000,
  );
}

/** "hoje às 14:00", "ontem às 9:30" ou "12/03 às 16:00". */
export function attendanceWhen(scheduledAt: string, today = localDate(), yesterday = localDate(1)) {
  const [date = '', time = ''] = scheduledAt.split(' ');
  const hour = time.slice(0, 5).replace(/^0/, '');
  if (date === today) return `hoje às ${hour}`;
  if (date === yesterday) return `ontem às ${hour}`;
  return `${date.slice(8, 10)}/${date.slice(5, 7)} às ${hour}`;
}

const reais = (cents: number | null) =>
  cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');

function parseReais(text: string) {
  const value = Number(text.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

function Row({
  item,
  receiving,
  busy,
  onAnswer,
}: {
  item: PendingAttendance;
  receiving: boolean;
  busy: boolean;
  onAnswer: Answer;
}) {
  const [value, setValue] = useState(reais(item.value_cents));
  const [invalid, setInvalid] = useState(false);
  const asksValue = !item.free && item.has_conversation;
  const paid = (outcome: AttendanceOutcome) => {
    if (!asksValue) return onAnswer(item, outcome);
    const parsed = parseReais(value);
    setInvalid(parsed === null);
    if (parsed !== null) onAnswer(item, outcome, parsed);
  };
  const fieldId = `attendanceValue${item.id}`;
  return (
    <li
      data-attendance-id={item.id}
      class="flex flex-col gap-3 border-t border-pz-line py-3.5 first:border-t-0 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
    >
      <div class="min-w-0">
        <p class="m-0 text-sm font-semibold text-pz-ink">
          {item.name} <span class="font-normal text-pz-muted">· {item.service}</span>
        </p>
        <p class="m-0 text-[13px] text-pz-muted">
          {attendanceWhen(item.scheduled_at)}
          {item.professional ? ` · com ${item.professional}` : ''}
          {item.free ? ' · gratuito' : ''}
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        {asksValue && (
          <label for={fieldId} class="flex items-center gap-1.5 text-[13px] text-pz-muted">
            R$
            <input
              id={fieldId}
              inputMode="decimal"
              value={value}
              placeholder="0,00"
              aria-label={`Valor recebido de ${item.name}`}
              aria-invalid={invalid ? 'true' : undefined}
              onInput={(event) => setValue(event.currentTarget.value)}
              class="h-10 w-24 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-sm tabular-nums text-pz-ink aria-[invalid=true]:border-pz-danger"
            />
          </label>
        )}
        {receiving ? (
          <Button data-outcome="received" disabled={busy} onClick={() => paid('received')}>
            Recebi
          </Button>
        ) : item.free ? (
          <Button data-outcome="done" disabled={busy} onClick={() => onAnswer(item, 'done')}>
            Aconteceu
          </Button>
        ) : (
          <>
            <Button data-outcome="paid" disabled={busy} onClick={() => paid('paid')}>
              Aconteceu e foi pago
            </Button>
            <Button
              data-outcome="unpaid"
              variant="ghost"
              disabled={busy}
              onClick={() => onAnswer(item, 'unpaid')}
            >
              Ainda não pagou
            </Button>
          </>
        )}
        {!receiving && (
          <Button
            data-outcome="no_show"
            variant="ghost"
            disabled={busy}
            onClick={() => onAnswer(item, 'no_show')}
          >
            Não compareceu
          </Button>
        )}
      </div>
    </li>
  );
}

function Section(props: {
  title: string;
  hint: string;
  items: PendingAttendance[];
  total: number;
  receiving: boolean;
  busy: number | null;
  onAnswer: Answer;
}) {
  if (!props.items.length) return null;
  return (
    <section
      data-attendance-section={props.receiving ? 'receive' : 'confirm'}
      aria-label={props.title}
      class="flex flex-col gap-3.5 rounded-xl border border-pz-line bg-pz-panel p-5"
    >
      <div>
        <h2 class="m-0 text-[15px] font-semibold text-pz-ink">
          {props.title} <span class="tabular-nums text-pz-muted">({props.total})</span>
        </h2>
        <p class="m-0 text-[13px] text-pz-muted">{props.hint}</p>
        <PartialListNote
          shown={props.items.length}
          total={props.total}
          rest="Os próximos aparecem conforme você responde."
        />
      </div>
      <ul class="m-0 flex list-none flex-col p-0">
        {props.items.map((item) => (
          <Row
            key={item.id}
            item={item}
            receiving={props.receiving}
            busy={props.busy === item.id}
            onAnswer={props.onAnswer}
          />
        ))}
      </ul>
    </section>
  );
}

/** Atendimentos que já passaram e os que ainda estão a receber, no topo da Agenda. */
export function AttendancePanel({
  data,
  busy = null,
  error = '',
  onAnswer,
}: {
  data: AttendanceLists;
  busy?: number | null;
  error?: string;
  onAnswer: Answer;
}) {
  if (!data.to_confirm.length && !data.to_receive.length) return null;
  return (
    <div class="flex flex-col gap-4">
      {error && (
        <p role="alert" class="m-0 text-[13px] text-pz-danger">
          {error}
        </p>
      )}
      <Section
        title="Para confirmar"
        hint="Esses horários já passaram. Conte o que aconteceu e o Pazo registra a venda e atualiza o funil."
        items={data.to_confirm}
        total={data.to_confirm_total}
        receiving={false}
        busy={busy}
        onAnswer={onAnswer}
      />
      <Section
        title="A receber"
        hint="Atendimentos feitos que ainda não foram pagos."
        items={data.to_receive}
        total={data.to_receive_total}
        receiving={true}
        busy={busy}
        onAnswer={onAnswer}
      />
    </div>
  );
}

let lists = noAttendance;
let loadedTenant: string | undefined;
let request = 0;

function paint(busy: number | null = null, error = '') {
  const count = lists.to_confirm_total + lists.to_receive_total;
  const badge = document.getElementById('agendaPendingCount');
  if (badge) {
    badge.hidden = count === 0;
    badge.textContent = String(count);
    badge.setAttribute('aria-label', `${count} pendência${count === 1 ? '' : 's'} na Agenda`);
  }
  const root = document.getElementById('attendancePendingRoot');
  if (root) render(h(AttendancePanel, { data: lists, busy, error, onAnswer: answer }), root);
}

async function answer(item: PendingAttendance, outcome: AttendanceOutcome, value?: number) {
  paint(item.id);
  try {
    const response = await apiFetch('/api/appointments/attendance', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: item.id, outcome, value }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      paint(null, data.error || 'Não foi possível salvar. Tente de novo.');
      if (response.status === 409) void refreshAttendance(true);
      return;
    }
    await refreshAttendance(true);
    void agendaHooks.loadAppointments();
  } catch {
    paint(null, 'Sem conexão. Tente de novo.');
  }
}

/** Busca as pendências do negócio aberto; sem `force`, só uma vez por negócio. */
export async function refreshAttendance(force = false) {
  const tenantId = currentUser.value?.tenantId;
  const enabled = Boolean(tenantId) && currentAccess.value?.modules?.agenda === true;
  if (!enabled) {
    lists = noAttendance;
    loadedTenant = undefined;
    return paint();
  }
  if (!force && loadedTenant === tenantId) return;
  loadedTenant = tenantId;
  const current = ++request;
  try {
    const response = await apiFetch('/api/appointments/attendance');
    if (!response.ok || current !== request || tenantId !== currentUser.value?.tenantId) return;
    lists = await response.json();
    paint();
  } catch {
    // A faixa e o número voltam na próxima abertura da Agenda.
  }
}
