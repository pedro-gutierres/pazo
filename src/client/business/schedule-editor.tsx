import { type ScheduleDay, weekdayNames } from '../../account/business-profile-contract';
import { scheduleOrder } from './business-draft';
import { markClass, TimeSelect } from './business-form-controls';

/** Grade de horários da semana. `idPrefix` separa os ids quando há duas grades na página. */
export function ScheduleEditor({
  days,
  onChange,
  idPrefix = '',
}: {
  days: ScheduleDay[];
  onChange: (days: ScheduleDay[]) => void;
  idPrefix?: string;
}) {
  const update = (day: number, patch: Partial<ScheduleDay>) =>
    onChange(days.map((item) => (item.day === day ? { ...item, ...patch } : item)));
  return (
    <div id={`${idPrefix}trainingSchedule`} class="flex flex-col divide-y divide-pz-line">
      {scheduleOrder.map((dayNumber) => {
        const day = days.find((item) => item.day === dayNumber)!;
        const name = weekdayNames[dayNumber];
        return (
          <div
            key={dayNumber}
            data-training-day={dayNumber}
            class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
          >
            <label class="flex min-w-[9rem] cursor-pointer items-center gap-2 text-sm font-medium text-pz-ink">
              <input
                type="checkbox"
                id={`${idPrefix}trainingDay-${dayNumber}`}
                checked={day.enabled}
                onChange={(event) => update(dayNumber, { enabled: event.currentTarget.checked })}
                class={markClass}
              />
              {name}
            </label>
            {day.enabled ? (
              <div class="flex flex-wrap items-center gap-1.5 text-[13px] text-pz-muted">
                <span>Das</span>
                <TimeSelect
                  id={`${idPrefix}schedule-${dayNumber}-start`}
                  label={`${name}, início`}
                  value={`${day.startHour}:${day.startMinute}`}
                  onChange={(value) =>
                    update(dayNumber, { startHour: value.slice(0, 2), startMinute: value.slice(3) })
                  }
                />
                <span>às</span>
                <TimeSelect
                  id={`${idPrefix}schedule-${dayNumber}-end`}
                  label={`${name}, término`}
                  value={`${day.endHour}:${day.endMinute}`}
                  onChange={(value) =>
                    update(dayNumber, { endHour: value.slice(0, 2), endMinute: value.slice(3) })
                  }
                />
              </div>
            ) : (
              <span class="text-[13px] text-pz-muted">Fechado</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
