import type { ComponentChildren } from 'preact';
import type { AttendanceObjective } from '../../rules/contract';
import { ruleTextLimits as limits } from '../../rules/contract';
import {
  Button,
  controlClass,
  cx,
  FieldShell,
  HelpButton,
  InputField,
  PanelSection,
  SelectControl,
} from '../components';
import type { PlaybookKey } from './playbook-group';

export type ServiceCondition = 'paid' | 'free' | 'both';
export type TeamCopy = 'solo' | 'team' | 'neutral';
export type CatalogChoice = { id: string; name: string; details: string };
export type CatalogView = {
  status: 'loading' | 'ready' | 'error';
  message: string;
  choices: CatalogChoice[];
  /** Nenhum item atende à condição: oferece o cadastro no catálogo. */
  canCreate: boolean;
};
export type MeetingView = {
  loading: boolean;
  loaded: boolean;
  hint: string;
  services: { id: string; label: string }[];
  serviceId: string;
  professionals: { id: number; name: string }[];
  closers: number[];
  solo: boolean;
};
export type ConfigState = {
  objective?: AttendanceObjective;
  teamCopy: TeamCopy;
  condition: ServiceCondition;
  catalog: CatalogView;
  guidance: Record<string, string>;
  checked: string[];
  order: string[];
  mode: string;
  /** Regra antiga de chat sem telefone: o número pode continuar em branco. */
  optionalPhone: boolean;
  meeting: MeetingView;
  soloWorkspace: boolean;
};
export type ConfigRefs = {
  servicePricing: HTMLSelectElement | null;
  catalogPicker: HTMLFieldSetElement | null;
  choiceInputs: Map<string, HTMLInputElement>;
  guidanceInputs: Map<string, HTMLTextAreaElement>;
  attendanceMode: HTMLSelectElement | null;
  whatsappPhone: HTMLInputElement | null;
  serviceSelect: HTMLSelectElement | null;
  closerInputs: Map<number, HTMLInputElement>;
  schedulingPolicy: HTMLSelectElement | null;
  escalationRule: HTMLTextAreaElement | null;
};

export type ConfigActions = {
  onCondition: (condition: ServiceCondition) => void;
  onChoice: (id: string, checked: boolean) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  onCreateItem: () => void;
  onMode: (mode: string) => void;
  onDigits: (event: Event) => void;
  onService: (id: string) => void;
  onClosers: () => void;
  onRefreshMeeting: () => void;
};

const roomLinkHelp =
  'A IA só envia este link para o cliente depois que a reunião for confirmada na agenda.';
const meetingServiceHelp =
  'Cadastre a reunião como um serviço no Catálogo, com a duração e como ela funciona. A IA usa essas informações para explicar a reunião ao contato.';
const closerHelp =
  'Quem faz as reuniões. Cadastre cada pessoa em Agenda > Profissionais: a IA marca a reunião conforme a agenda de cada uma.\n\nEm vendas, essa pessoa costuma ser chamada de closer.';

function Slot({
  group,
  renderPlaybook,
}: {
  group: PlaybookKey;
  renderPlaybook?: (key: PlaybookKey) => ComponentChildren;
}) {
  return <div data-playbook-mount={group}>{renderPlaybook?.(group)}</div>;
}

function phoneBlankHint(copy: TeamCopy) {
  return copy === 'solo'
    ? 'Com o número em branco, você assume neste mesmo chat.'
    : copy === 'team'
      ? 'Com o número em branco, a equipe assume neste mesmo chat.'
      : 'Com o número em branco, você ou sua equipe assumem neste mesmo chat.';
}

function MeetingFields({
  state,
  actions,
  refs,
}: {
  state: ConfigState;
  actions: ConfigActions;
  refs?: ConfigRefs;
}) {
  const { meeting } = state;
  const online = state.mode === 'local_agenda_with_room_link';
  const closersHidden = !online || meeting.solo || state.soloWorkspace;
  const names = meeting.professionals
    .filter((pro) => meeting.closers.includes(pro.id))
    .map((pro) => pro.name);
  const soloCopy = meeting.solo || state.teamCopy === 'solo';
  return (
    <div data-meeting-fields class="flex flex-col gap-4" hidden={!online}>
      <InputField
        id="ruleRoomLink"
        type="url"
        name="room_link"
        label="Link da sala de reunião"
        help={roomLinkHelp}
        hint="Cole o link da sua sala pessoal do Zoom ou o link de uma reunião futura do Google Meet que ainda estará válido na data do atendimento."
        maxLength={limits.roomUrl}
        placeholder="https://"
        required
        disabled={!online}
        hidden={!online}
        shell={{ 'data-room-link': true }}
      />
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FieldShell id="ruleMeetingService" label="Serviço" help={meetingServiceHelp}>
          <SelectControl
            id="ruleMeetingService"
            labelledBy="ruleMeetingService-label"
            name="service_id"
            required
            disabled={!online}
            selectRef={(el) => {
              if (refs) refs.serviceSelect = el;
            }}
            value={meeting.serviceId}
            onChange={(event) => actions.onService(event.currentTarget.value)}
            options={[
              {
                value: '',
                label:
                  meeting.loaded && !meeting.services.length
                    ? 'Nenhum serviço disponível'
                    : 'Selecione o serviço',
              },
              ...meeting.services.map((item) => ({ value: item.id, label: item.label })),
            ]}
          />
        </FieldShell>
        <div class="flex flex-col gap-1.5" data-meeting-closers-field hidden={closersHidden}>
          <span class="flex items-center gap-1.5 text-sm font-medium text-pz-ink">
            Quem faz a reunião (closer)
            <HelpButton title="Quem faz a reunião" text={closerHelp} />
          </span>
          <details class="group relative" data-meeting-closers>
            <summary
              class={cx(
                controlClass,
                'flex h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden',
              )}
            >
              <span data-closer-summary class="truncate">
                {names.join(', ') || 'Selecione quem faz a reunião'}
              </span>
              <span aria-hidden="true" class="text-pz-muted">
                ⌄
              </span>
            </summary>
            <div
              data-closer-options
              class="mt-1.5 flex max-h-56 flex-col gap-2 overflow-auto rounded-lg border border-pz-line bg-pz-panel p-3"
              onChange={() => actions.onClosers()}
            >
              {!meeting.loaded ? (
                <p class="m-0 text-[13px] text-pz-muted">Carregando profissionais…</p>
              ) : meeting.professionals.length ? (
                meeting.professionals.map((pro) => (
                  <label
                    key={pro.id}
                    class="flex cursor-pointer items-center gap-2.5 text-sm text-pz-ink"
                  >
                    <input
                      type="checkbox"
                      name="professional_ids"
                      value={String(pro.id)}
                      defaultChecked={meeting.closers.includes(pro.id)}
                      disabled={closersHidden}
                      ref={(el) => {
                        if (!refs) return;
                        if (el) refs.closerInputs.set(pro.id, el);
                        else if (refs.closerInputs.get(pro.id)?.isConnected === false)
                          refs.closerInputs.delete(pro.id);
                      }}
                      class="h-4 w-4 accent-[var(--pz-primary)]"
                    />
                    <span>{pro.name}</span>
                  </label>
                ))
              ) : (
                <p class="m-0 text-[13px] text-pz-muted">Não há profissionais disponíveis.</p>
              )}
            </div>
          </details>
        </div>
      </div>
      <p data-professionals-status class="m-0 text-[13px] text-pz-muted" role="status">
        {meeting.hint}
      </p>
      <div>
        <Button
          variant="ghost"
          data-refresh-professionals=""
          disabled={meeting.loading}
          onClick={() => actions.onRefreshMeeting()}
        >
          {soloCopy ? 'Atualizar serviços' : 'Atualizar serviços e profissionais'}
        </Button>
      </div>
    </div>
  );
}

/** Blocos da configuração para regras de qualificação e encaminhamento. */
export function QualifySections({
  state,
  actions,
  refs,
  renderPlaybook,
}: {
  state: ConfigState;
  actions: ConfigActions;
  refs?: ConfigRefs;
  renderPlaybook?: (key: PlaybookKey) => ComponentChildren;
}) {
  const chat = state.mode === 'chat';
  const online = state.mode === 'local_agenda_with_room_link';
  return (
    <>
      <Slot group="qualification_questions" renderPlaybook={renderPlaybook} />
      <PanelSection title="Encaminhamento">
        <SelectControl
          id="ruleAttendanceMode"
          name="attendance_mode"
          aria-label="Tipo de encaminhamento"
          required
          selectRef={(el) => {
            if (refs) refs.attendanceMode = el;
          }}
          value={state.mode}
          onChange={(event) => actions.onMode(event.currentTarget.value)}
          options={[
            { value: '', label: 'Selecione' },
            {
              value: 'chat',
              label: 'Enviar ao contato o WhatsApp de quem vai continuar o atendimento',
            },
            {
              value: 'local_agenda_with_room_link',
              label: 'Agendar reunião no Google Meet ou no Zoom',
            },
          ]}
        />
        <div data-qualification-phone-field class="flex flex-col gap-1.5" hidden={!chat}>
          <label for="ruleQualificationPhone" class="text-sm font-medium text-pz-ink">
            WhatsApp para encaminhamento
          </label>
          <input
            id="ruleQualificationPhone"
            ref={(el) => {
              if (refs) refs.whatsappPhone = el;
            }}
            type="tel"
            name="whatsapp_phone"
            inputMode="numeric"
            pattern="[0-9]{10,13}"
            maxLength={16}
            autoComplete="off"
            disabled={!chat}
            required={chat && !state.optionalPhone}
            aria-describedby={state.optionalPhone ? 'ruleQualificationPhoneHint' : undefined}
            onInput={actions.onDigits}
            class={cx(controlClass, 'h-11 max-w-[15rem]')}
          />
          <p
            id="ruleQualificationPhoneHint"
            data-qualification-phone-hint
            class="m-0 text-[13px] text-pz-muted"
            hidden={!state.optionalPhone}
          >
            {phoneBlankHint(state.teamCopy)}
          </p>
        </div>
        <MeetingFields state={state} actions={actions} refs={refs} />
      </PanelSection>
      <div data-meeting-schedule hidden={!online}>
        <PanelSection title="Como definir o dia e o horário da reunião?">
          <SelectControl
            id="ruleMeetingPolicy"
            name="scheduling_policy"
            aria-label="Como definir o dia e o horário da reunião?"
            required
            disabled={!online}
            selectRef={(el) => {
              if (refs) refs.schedulingPolicy = el;
            }}
            options={[
              { value: '', label: 'Selecione' },
              {
                value: 'customer_preference',
                label:
                  'Perguntar o dia e o horário de preferência do contato e sugerir o próximo horário livre se estiver ocupado',
              },
              {
                value: 'earliest_available',
                label:
                  'Oferecer o horário livre mais próximo, pelo menos 3 horas após o contato concordar em prosseguir',
              },
            ]}
          />
        </PanelSection>
      </div>
    </>
  );
}

/** Blocos da configuração para regras de triagem e suporte. */
export function SupportSections({
  refs,
  renderPlaybook,
}: {
  refs?: ConfigRefs;
  renderPlaybook?: (key: PlaybookKey) => ComponentChildren;
}) {
  return (
    <>
      <Slot group="faq_items" renderPlaybook={renderPlaybook} />
      <PanelSection title="Encaminhamento">
        <textarea
          ref={(el) => {
            if (refs) refs.escalationRule = el;
          }}
          name="escalation_rule"
          rows={3}
          maxLength={limits.long}
          aria-label="Situações de encaminhamento (opcional)"
          placeholder="Ex.: quando o cliente pedir reembolso, relatar um problema ou solicitar orçamento personalizado."
          class={cx(controlClass, 'py-2.5 leading-relaxed')}
        />
      </PanelSection>
    </>
  );
}
