import { pz } from '../../shared/pz-classes';
import { cx } from '../components/cx';
import type { AttendanceProfileSummary } from '../../attendance/profiles/attendance-profile-contract';
import type { ManagedConnection } from '../../channels/core/connection-contract';

export function AttendanceConnectionsPanel({
  connections,
  profiles,
  busy,
  onSwitchBinding,
  onToggleConnectionAi,
  onAddConnection,
}: {
  connections: ManagedConnection[];
  profiles: AttendanceProfileSummary[];
  busy: boolean;
  onSwitchBinding: (input: {
    channelAccountId: number;
    attendanceId: string;
    expectedBindingRevision: number | null;
    expectedConnectionVersion: number;
  }) => Promise<boolean> | undefined;
  onToggleConnectionAi: (item: ManagedConnection) => Promise<boolean> | undefined;
  onAddConnection?: () => void;
}) {
  const active = connections.filter((c) => c.status !== 'disconnected');
  const hasMultipleOrUnbound = active.length > 1 || active.some((c) => !c.attendanceId);
  if (!hasMultipleOrUnbound) return null;

  return (
    <section
      class={`${pz.panel} flex flex-col gap-3 p-4`}
      aria-labelledby="attendanceConnectionsHeading"
      data-attendance-connections
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 id="attendanceConnectionsHeading" class="m-0 text-sm font-semibold text-pz-ink">
          Conexões deste negócio ({active.length})
        </h3>
        {onAddConnection && (
          <button
            type="button"
            class={pz.secondary}
            data-attendance-add-connection
            onClick={onAddConnection}
          >
            Adicionar conexão
          </button>
        )}
      </div>
      <ul class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
        {active.map((item) => {
          const healthy =
            item.status === 'connected' &&
            item.healthStatus !== 'disconnected' &&
            item.healthStatus !== 'error';
          return (
            <li
              key={item.id}
              data-attendance-connection-row={item.id}
              class="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
            >
              <div class="flex min-w-0 flex-col gap-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-sm font-semibold text-pz-ink">{item.label}</span>
                  <span class="rounded bg-pz-soft px-2 py-0.5 text-xs font-medium text-pz-muted">
                    {item.channel === 'instagram' ? 'Instagram' : 'WhatsApp'}
                  </span>
                  <span
                    class={cx(
                      'inline-flex h-[22px] items-center rounded px-2 text-xs font-medium',
                      healthy
                        ? item.aiEnabled
                          ? 'bg-pz-success-soft text-pz-success'
                          : 'bg-pz-soft text-pz-muted'
                        : 'bg-pz-attention-soft text-pz-attention',
                    )}
                  >
                    {!healthy ? 'Requer atenção' : item.aiEnabled ? 'IA ligada' : 'IA pausada'}
                  </span>
                </div>
                {!item.attendanceId && (
                  <span class="text-xs text-pz-attention">
                    Escolha qual atendimento esta conexão vai usar antes de ligar a IA.
                  </span>
                )}
              </div>
              <div class="flex flex-wrap items-center gap-2">
                {profiles.length > 0 && (
                  <label class="flex items-center gap-1.5 text-xs font-medium text-pz-muted">
                    <span>Atendimento</span>
                    <select
                      aria-label={`Atendimento de ${item.label}`}
                      data-connection-binding-select={item.id}
                      class={`${pz.control} h-9 py-1 text-[13px]`}
                      value={item.attendanceId ?? ''}
                      disabled={busy}
                      onChange={(event) => {
                        const nextId = event.currentTarget.value;
                        if (!nextId || nextId === item.attendanceId) return;
                        void onSwitchBinding({
                          channelAccountId: item.id,
                          attendanceId: nextId,
                          expectedBindingRevision: item.bindingRevision ?? null,
                          expectedConnectionVersion: item.connectionVersion,
                        });
                      }}
                    >
                      {!item.attendanceId && <option value="">Escolher atendimento…</option>}
                      {profiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  data-connection-toggle-ai={item.id}
                  class={item.aiEnabled ? pz.secondary : pz.primary}
                  disabled={busy || !healthy || !item.attendanceId}
                  onClick={() => void onToggleConnectionAi(item)}
                >
                  {item.aiEnabled ? 'Pausar IA' : 'Ligar IA'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
