import {
  Badge,
  type BadgeTone,
  controlClass,
  cx,
  InstagramIcon,
  SelectControl,
  type SelectOption,
  WhatsAppIcon,
} from '../components';

export type AgendaProfessional = { name: string; color: string } | null;

export type AgendaItem = {
  id: number;
  contactName: string;
  contact: string;
  service: string;
  time: string;
  when: string;
  status: string;
  notes: string;
  createdBy: string;
  professional: AgendaProfessional;
  channel?: 'whatsapp' | 'instagram';
};

export type CalendarDay = {
  key: string;
  day: number;
  today: boolean;
  selected: boolean;
  count: number;
  pending: boolean;
};

const statuses: Record<string, { label: string; tone: BadgeTone }> = {
  awaiting_payment: { label: 'Esperando pagamento', tone: 'neutral' },
  confirmed: { label: 'Confirmado', tone: 'success' },
  completed: { label: 'Concluído', tone: 'neutral' },
  no_show: { label: 'Não compareceu', tone: 'danger' },
  canceled: { label: 'Cancelado', tone: 'danger' },
};

export function StatusBadge({ status }: { status: string }) {
  const item = statuses[status] ?? { label: 'Agendado', tone: 'attention' as const };
  return (
    <Badge tone={item.tone} marker>
      {item.label}
    </Badge>
  );
}

function Professional({ professional }: { professional: AgendaProfessional }) {
  if (!professional) return null;
  return (
    <span class="inline-flex max-w-full items-center gap-1.5 rounded bg-pz-soft px-2 py-0.5 text-xs font-medium text-pz-ink">
      <span
        aria-hidden="true"
        class="h-2 w-2 shrink-0 rotate-45 rounded-[1px]"
        style={{ background: professional.color }}
      />
      <span class="truncate">{professional.name}</span>
    </span>
  );
}

const small =
  'inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

/** Dias do mês. */
export function CalendarGrid({
  leading,
  days,
  onSelectDay,
}: {
  leading: number;
  days: CalendarDay[];
  onSelectDay?: (dateKey: string) => void;
}) {
  return (
    <>
      {Array.from({ length: leading }, (_, index) => (
        <div key={'blank-' + index} aria-hidden="true" class="min-h-[64px]" />
      ))}
      {days.map((day) => (
        <button
          key={day.key}
          type="button"
          data-cal-date={day.key}
          aria-pressed={day.selected}
          onClick={() => onSelectDay?.(day.key)}
          aria-label={
            day.count
              ? `${day.day}, ${day.count} ${day.count === 1 ? 'atendimento' : 'atendimentos'}`
              : undefined
          }
          class={cx(
            'flex min-h-[64px] flex-col justify-between gap-1 rounded-lg border p-1.5 text-left transition-colors sm:p-2',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pz-accent',
            day.selected
              ? 'border-pz-primary bg-pz-primary text-pz-on-primary'
              : day.today
                ? 'border-pz-ink bg-pz-panel text-pz-ink'
                : 'border-pz-line bg-pz-panel text-pz-ink hover:border-pz-control hover:bg-pz-soft',
          )}
        >
          <span class="flex items-center justify-between gap-1">
            <span class="text-[13px] font-semibold tabular-nums">{day.day}</span>
            {day.today && (
              <span
                class={cx(
                  'hidden text-[10px] font-semibold sm:inline',
                  day.selected ? 'text-pz-on-primary' : 'text-pz-accent',
                )}
              >
                Hoje
              </span>
            )}
          </span>
          {day.count > 0 && (
            <span
              aria-hidden="true"
              class={cx(
                'flex items-center gap-1 truncate text-[10px] font-medium',
                day.selected
                  ? 'text-pz-on-primary'
                  : day.pending
                    ? 'text-pz-attention'
                    : 'text-pz-muted',
              )}
            >
              <span
                class={cx(
                  'h-1.5 w-1.5 shrink-0 rotate-45 rounded-[1px]',
                  day.selected
                    ? 'bg-current'
                    : day.pending
                      ? 'bg-pz-attention-mark'
                      : 'bg-pz-muted',
                )}
              />
              <span class="truncate">
                {day.count}
                <span class="hidden sm:inline">
                  {day.count === 1 ? ' atendimento' : ' atendimentos'}
                </span>
              </span>
            </span>
          )}
        </button>
      ))}
    </>
  );
}

export type AgendaRowActions = {
  onDetails?: (id: number) => void;
  onConversation?: (id: number) => void;
  onDelete?: (id: number) => void;
};

/** Atendimentos do dia escolhido, com as ações de cada um. */
export function DailySchedule({
  items,
  actions,
}: {
  items: AgendaItem[];
  actions?: AgendaRowActions;
}) {
  if (!items.length)
    return (
      <div class="flex flex-col items-center gap-2 p-8 text-center">
        <span
          aria-hidden="true"
          class="h-2.5 w-2.5 rotate-45 rounded-[2px] border border-pz-control"
        />
        <p class="m-0 text-[13px] text-pz-muted">Nenhum agendamento neste dia.</p>
      </div>
    );
  return (
    <>
      {items.map((item) => {
        const Icon = item.channel === 'instagram' ? InstagramIcon : WhatsAppIcon;
        return (
          <article
            key={item.id}
            class="flex flex-col gap-2.5 rounded-xl border border-pz-line bg-pz-panel p-3.5 transition-colors hover:border-pz-control"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2.5">
                <span class="shrink-0 rounded-md bg-pz-soft px-2 py-1 text-[13px] font-semibold tabular-nums text-pz-ink">
                  {item.time}
                </span>
                <div class="min-w-0">
                  <h4 class="m-0 truncate text-sm font-semibold leading-tight text-pz-ink">
                    {item.contactName}
                  </h4>
                  <span class="block truncate text-[12px] tabular-nums text-pz-muted">
                    {item.contact}
                  </span>
                </div>
              </div>
              <StatusBadge status={item.status} />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-pz-line pt-2.5 text-[13px] text-pz-ink">
              <span class="min-w-0 truncate font-medium">{item.service}</span>
              <Professional professional={item.professional} />
            </div>
            {item.notes && <p class="m-0 text-[13px] italic text-pz-muted">“{item.notes}”</p>}
            <div class="flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                data-agenda-action="details"
                data-app-id={item.id}
                title="Ver mais informações"
                onClick={() => actions?.onDetails?.(item.id)}
                class={cx(small, 'border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft')}
              >
                Ver mais
              </button>
              {item.channel && (
                <button
                  type="button"
                  data-agenda-action="conversation"
                  data-app-id={item.id}
                  title="Abrir conversa"
                  onClick={() => actions?.onConversation?.(item.id)}
                  class={cx(small, 'border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft')}
                >
                  <Icon size={13} />
                  {item.channel === 'instagram' ? 'Instagram' : 'WhatsApp'}
                </button>
              )}
              {actions?.onDelete && (
                <button
                  type="button"
                  data-agenda-action="delete"
                  data-app-id={item.id}
                  title="Excluir agendamento"
                  aria-label="Excluir agendamento"
                  onClick={() => actions.onDelete?.(item.id)}
                  class={cx(
                    small,
                    'border-transparent px-2 text-pz-muted hover:bg-pz-danger-soft hover:text-pz-danger',
                  )}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    class="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.6"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.2a1.5 1.5 0 001.5 1.3h6.4a1.5 1.5 0 001.5-1.3L17.5 7M10 11v6M14 11v6" />
                  </svg>
                </button>
              )}
            </div>
          </article>
        );
      })}
    </>
  );
}

/** Linhas da tabela "Agendamentos do período". */
export function AppointmentRows({
  items,
  onDetails,
}: {
  items: AgendaItem[];
  onDetails?: (id: number) => void;
}) {
  if (!items.length)
    return (
      <tr>
        <td colSpan={6} class="p-8 text-center text-[13px] text-pz-muted">
          Nenhum agendamento encontrado para os filtros selecionados.
        </td>
      </tr>
    );
  return (
    <>
      {items.map((item) => (
        <tr key={item.id} class="align-top hover:bg-pz-soft/60">
          <td class="px-4 py-3">
            <div class="font-semibold text-pz-ink">{item.contactName}</div>
            <div class="text-[12px] tabular-nums text-pz-muted">{item.contact}</div>
          </td>
          <td class="px-4 py-3">
            <div class="font-medium text-pz-ink">{item.service}</div>
            {item.professional && (
              <div class="mt-1">
                <Professional professional={item.professional} />
              </div>
            )}
          </td>
          <td class="whitespace-nowrap px-4 py-3 tabular-nums text-pz-ink">{item.when}</td>
          <td class="px-4 py-3">
            <StatusBadge status={item.status} />
          </td>
          <td class="px-4 py-3 text-pz-muted">{item.createdBy}</td>
          <td class="whitespace-nowrap px-4 py-3 text-center">
            <button
              type="button"
              data-agenda-action="details"
              data-app-id={item.id}
              onClick={() => onDetails?.(item.id)}
              class={cx(small, 'border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft')}
            >
              Ver mais
            </button>
          </td>
        </tr>
      ))}
    </>
  );
}

const statusFilters = [
  { value: 'todos', label: 'Todas as situações' },
  { value: 'scheduled', label: 'Agendadas' },
  { value: 'confirmed', label: 'Confirmados' },
  { value: 'completed', label: 'Concluídos' },
  { value: 'no_show', label: 'Não compareceram' },
  { value: 'canceled', label: 'Cancelados' },
];

/** Busca e situação da tabela. */
export function AppointmentFilters({
  search = '',
  status = 'todos',
  onSearch,
  onStatus,
  onChange,
}: {
  search?: string;
  status?: string;
  onSearch?: (value: string) => void;
  onStatus?: (value: string) => void;
  onChange?: () => void;
}) {
  return (
    <div class="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
      <span class="relative block w-full sm:w-64">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pz-muted"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path d="M20 20l-4.4-4.4" />
        </svg>
        <input
          type="text"
          id="appointmentSearchInput"
          aria-label="Buscar agendamentos"
          placeholder="Buscar por contato ou serviço…"
          value={search}
          onInput={(event) => {
            onSearch?.(event.currentTarget.value);
            onChange?.();
          }}
          class={cx(controlClass, 'h-11 pl-9 text-sm')}
        />
      </span>
      <span class="block w-full sm:w-52">
        <SelectControl
          id="appointmentStatusFilter"
          aria-label="Situação"
          value={status}
          options={statusFilters}
          onChange={(event) => {
            onStatus?.(event.currentTarget.value);
            onChange?.();
          }}
        />
      </span>
    </div>
  );
}

/** Filtro da lista do dia por profissional. */
export function ProfessionalFilter({
  professionals,
  value,
  onChange,
}: {
  professionals: { id: number; name: string }[];
  value?: string;
  onChange?: (value: string) => void;
}) {
  const options: SelectOption[] = [
    { value: '', label: 'Todos os atendimentos' },
    ...(professionals.length
      ? professionals.map((professional, index) => ({
          value: String(professional.id),
          label: professional.name,
          ...(index === 0 ? { 'data-divider-before': '' } : {}),
        }))
      : [
          {
            value: 'none',
            label: 'Sem profissionais cadastrados',
            disabled: true,
            'data-divider-before': '',
          },
        ]),
  ];
  return (
    <SelectControl
      id="dailyProfessionalFilter"
      aria-label="Filtrar os atendimentos do dia por profissional"
      value={value}
      onChange={(event) => onChange?.(event.currentTarget.value)}
      options={options}
    />
  );
}
