import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { FollowupMode, TemplateVariable } from '../../crm/followup-contract';
import type { FollowupTemplate } from '../../crm/followup-contract';
import {
  Badge,
  type BadgeTone,
  Button,
  controlClass,
  cx,
  FieldShell,
  PartialListNote,
  SelectControl,
} from '../components';
import { localDate, type Stage } from './crm-shared';

export type FollowupStep = {
  enabled: boolean;
  delay_minutes: number;
  message_mode: FollowupMode;
  message_body: string | null;
  template_name: string | null;
  template_language: string | null;
  template_params: TemplateVariable[];
  active_hours_start: string;
  active_hours_end: string;
  active_days: number[];
  allowed_stage_ids: string[];
};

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

const week = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const delayUnits = {
  minutes: { label: 'minutos', factor: 1, max: 43200 },
  hours: { label: 'horas', factor: 60, max: 720 },
  days: { label: 'dias', factor: 1440, max: 30 },
} as const;
type DelayUnit = keyof typeof delayUnits;

export function naturalDelayUnit(delayMinutes: number): DelayUnit {
  if (delayMinutes % 1440 === 0) return 'days';
  if (delayMinutes % 60 === 0) return 'hours';
  return 'minutes';
}

export function templateKey(name: string | null, language: string | null) {
  return name && language ? JSON.stringify([name, language]) : '';
}

const modes = [
  { value: 'fixed', label: 'Texto fixo · dentro de 24h' },
  { value: 'ai_contextual', label: 'Texto da IA · dentro de 24h' },
  { value: 'meta_template', label: 'Modelo aprovado da Meta · após 24h' },
];
const sources = [
  { value: 'contact_name', label: 'Nome do contato' },
  { value: 'business_name', label: 'Nome do negócio' },
  { value: 'fixed', label: 'Texto fixo' },
];
const hint = 'm-0 text-[13px] text-pz-muted';
const grid = 'grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] items-end gap-3';

function Toggle({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  children: ComponentChildren;
}) {
  return (
    <label
      class={cx(
        'inline-flex min-h-9 cursor-pointer select-none items-center gap-2 rounded-lg border px-3 text-[13px] font-medium transition-colors',
        'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent',
        checked
          ? 'border-pz-primary bg-pz-primary text-pz-on-primary'
          : 'border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft',
      )}
    >
      <input
        type="checkbox"
        class="sr-only"
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      {children}
    </label>
  );
}

function Templates({
  step,
  id,
  templates,
  onChange,
}: {
  step: FollowupStep;
  id: string;
  templates?: FollowupTemplate[];
  onChange: () => void;
}) {
  const key = templateKey(step.template_name, step.template_language);
  const known = templates?.some((item) => templateKey(item.name, item.language) === key);
  const options = [
    { value: '', label: 'Selecione um modelo aprovado' },
    ...(key && !known
      ? [{ value: key, label: (step.template_name || '') + ' · ' + (step.template_language || '') }]
      : []),
    ...(templates ?? []).map((item) => ({
      value: templateKey(item.name, item.language),
      label: item.name + ' · ' + item.language + (item.compatible ? '' : ' · incompatível'),
      disabled: !item.compatible,
    })),
  ];
  const current = templates?.find((item) => templateKey(item.name, item.language) === key);
  return (
    <div class="flex flex-col gap-3">
      <FieldShell id={`${id}-template`} label="Modelo aprovado pela Meta">
        <SelectControl
          id={`${id}-template`}
          labelledBy={`${id}-template-label`}
          required
          value={key}
          options={options}
          onChange={(event) => {
            const template = templates?.find(
              (item) => templateKey(item.name, item.language) === event.currentTarget.value,
            );
            step.template_name = template?.name ?? null;
            step.template_language = template?.language ?? null;
            step.template_params = (template?.slots ?? []).map((slot) => ({
              ...slot,
              source: 'contact_name',
              fallback: '',
            }));
            onChange();
          }}
        />
      </FieldShell>
      {current ? (
        <p class={cx(hint, 'whitespace-pre-line rounded-lg bg-pz-soft p-3')}>{current.preview}</p>
      ) : (
        !templates && (
          <p class={hint}>
            Clique em "Carregar modelos aprovados pela Meta" para alterar a seleção.
          </p>
        )
      )}
      {step.template_params.map((param, index) => {
        const field = `${id}-param-${index}`;
        return (
          <div key={field} class={grid}>
            <FieldShell
              id={`${field}-source`}
              label={
                (param.component === 'header' ? 'Cabeçalho' : 'Corpo') +
                ' {{' +
                param.position +
                '}}'
              }
            >
              <SelectControl
                id={`${field}-source`}
                labelledBy={`${field}-source-label`}
                value={param.source}
                options={sources}
                onChange={(event) => {
                  param.source = event.currentTarget.value as TemplateVariable['source'];
                  onChange();
                }}
              />
            </FieldShell>
            <FieldShell id={`${field}-fallback`} label="Texto fixo ou alternativo">
              <input
                id={`${field}-fallback`}
                maxLength={150}
                required
                value={param.fallback}
                onInput={(event) => {
                  param.fallback = event.currentTarget.value;
                  onChange();
                }}
                class={cx(controlClass, 'h-11')}
              />
            </FieldShell>
          </div>
        );
      })}
    </div>
  );
}

function Step({
  step,
  index,
  count,
  stages,
  templates,
  stepKey,
  onChange,
  onMove,
  onRemove,
}: {
  step: FollowupStep;
  index: number;
  count: number;
  stages: Stage[];
  templates?: FollowupTemplate[];
  stepKey: string;
  onChange: () => void;
  onMove: (offset: number) => void;
  onRemove: () => void;
}) {
  const id = `followup-${stepKey}`;
  // A unidade e o número digitado ficam com o passo enquanto a pessoa edita.
  const [unitName, setUnitName] = useState(() => naturalDelayUnit(step.delay_minutes));
  const unit = delayUnits[unitName];
  const [delayText, setDelayText] = useState(() => String(step.delay_minutes / unit.factor));
  const setDelay = (text: string, next: DelayUnit) => {
    setDelayText(text);
    setUnitName(next);
    step.delay_minutes = Math.max(
      1,
      Math.min(43200, Math.round(Number(text) * delayUnits[next].factor)),
    );
    onChange();
  };
  return (
    <section
      class="flex flex-col gap-4 rounded-xl border border-pz-line p-4"
      aria-labelledby={`${id}-heading`}
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3
          id={`${id}-heading`}
          class="m-0 flex items-center gap-2 text-sm font-semibold text-pz-ink"
        >
          Passo {index + 1}
          {!step.enabled && <Badge>Pausado</Badge>}
        </h3>
        <label class="flex cursor-pointer items-center gap-2 text-[13px] font-medium text-pz-ink">
          <input
            type="checkbox"
            checked={step.enabled}
            onChange={(event) => {
              step.enabled = event.currentTarget.checked;
              onChange();
            }}
            class="h-4 w-4 accent-[var(--pz-primary)]"
          />
          Ativo
        </label>
      </div>
      <div class={grid}>
        <FieldShell id={`${id}-delay`} label="Aguardar">
          <input
            id={`${id}-delay`}
            type="number"
            min="1"
            step="1"
            max={unit.max}
            required
            value={delayText}
            onInput={(event) => setDelay(event.currentTarget.value, unitName)}
            class={cx(controlClass, 'h-11')}
          />
        </FieldShell>
        <FieldShell id={`${id}-unit`} label="Unidade">
          <SelectControl
            id={`${id}-unit`}
            labelledBy={`${id}-unit-label`}
            value={unitName}
            options={Object.entries(delayUnits).map(([value, item]) => ({
              value,
              label: item.label,
            }))}
            onChange={(event) => setDelay(delayText, event.currentTarget.value as DelayUnit)}
          />
        </FieldShell>
        <FieldShell id={`${id}-mode`} label="Tipo de envio" class="col-span-full sm:col-span-1">
          <SelectControl
            id={`${id}-mode`}
            labelledBy={`${id}-mode-label`}
            value={step.message_mode}
            options={modes}
            onChange={(event) => {
              step.message_mode = event.currentTarget.value as FollowupMode;
              onChange();
            }}
          />
        </FieldShell>
      </div>
      {step.message_mode === 'meta_template' ? (
        <Templates step={step} id={id} templates={templates} onChange={onChange} />
      ) : (
        <FieldShell
          id={`${id}-body`}
          label={step.message_mode === 'fixed' ? 'Mensagem' : 'Instrução breve para a IA'}
          hint={
            step.message_mode === 'fixed'
              ? 'Use {{nome}} para o nome do contato e {{negocio}} para o nome do negócio.'
              : undefined
          }
        >
          <textarea
            id={`${id}-body`}
            required
            rows={3}
            maxLength={step.message_mode === 'fixed' ? 1000 : 400}
            value={step.message_body ?? ''}
            onInput={(event) => {
              step.message_body = event.currentTarget.value;
              onChange();
            }}
            class={cx(controlClass, 'py-2.5')}
          />
        </FieldShell>
      )}
      <div class={grid}>
        {(
          [
            ['Enviar a partir de', 'active_hours_start'],
            ['Enviar até', 'active_hours_end'],
          ] as const
        ).map(([label, prop]) => (
          <FieldShell key={prop} id={`${id}-${prop}`} label={label}>
            <input
              id={`${id}-${prop}`}
              type="time"
              required
              value={step[prop]}
              onInput={(event) => {
                step[prop] = event.currentTarget.value;
                onChange();
              }}
              class={cx(controlClass, 'h-11')}
            />
          </FieldShell>
        ))}
      </div>
      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-2 p-0 text-sm font-medium text-pz-ink">Dias de envio</legend>
        <div class="flex flex-wrap gap-1.5">
          {week.map((name, day) => (
            <Toggle
              key={name}
              checked={step.active_days.includes(day)}
              onChange={(on) => {
                step.active_days = on
                  ? [...step.active_days, day]
                  : step.active_days.filter((item) => item !== day);
                onChange();
              }}
            >
              {name}
            </Toggle>
          ))}
        </div>
      </fieldset>
      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-2 p-0 text-sm font-medium text-pz-ink">
          Estágios elegíveis{' '}
          <span class="font-normal text-pz-muted">(sem seleção: todos os abertos)</span>
        </legend>
        <div class="flex flex-wrap gap-1.5">
          {stages.map((stage) => (
            <Toggle
              key={stage.id}
              checked={step.allowed_stage_ids.includes(stage.id)}
              onChange={(on) => {
                step.allowed_stage_ids = on
                  ? [...step.allowed_stage_ids, stage.id]
                  : step.allowed_stage_ids.filter((item) => item !== stage.id);
                onChange();
              }}
            >
              {stage.name}
            </Toggle>
          ))}
        </div>
      </fieldset>
      <div class="flex flex-wrap gap-2 border-t border-pz-line pt-3">
        <Button class="min-h-8 px-3 text-[13px]" disabled={index === 0} onClick={() => onMove(-1)}>
          Subir
        </Button>
        <Button
          class="min-h-8 px-3 text-[13px]"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        >
          Descer
        </Button>
        <Button variant="danger" class="min-h-8 px-3 text-[13px]" onClick={onRemove}>
          Remover passo
        </Button>
      </div>
    </section>
  );
}

/** Passos da sequência. Os campos editam os objetos de `steps`; `onChange` pede um novo desenho. */
export function FollowupSteps({
  steps,
  stages,
  templates,
  keyOf,
  onChange,
}: {
  steps: FollowupStep[];
  stages: Stage[];
  templates?: FollowupTemplate[];
  keyOf: (step: FollowupStep) => string;
  onChange: () => void;
}) {
  if (!steps.length) return <p class={hint}>Nenhum passo configurado ainda.</p>;
  return (
    <>
      {steps.map((step, index) => (
        <Step
          key={keyOf(step)}
          stepKey={keyOf(step)}
          step={step}
          index={index}
          count={steps.length}
          stages={stages}
          templates={templates}
          onChange={onChange}
          onMove={(offset) => {
            const next = index + offset;
            const current = steps[index];
            const target = steps[next];
            if (!current || !target) return;
            steps[index] = target;
            steps[next] = current;
            onChange();
          }}
          onRemove={() => {
            steps.splice(index, 1);
            onChange();
          }}
        />
      ))}
    </>
  );
}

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
  module_disabled: 'Módulo desativado',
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
        <p class={hint}>Nenhum registro.</p>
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

export type FollowupAuditState = {
  upcoming: AuditEntry[];
  recent: AuditEntry[];
  /** Totais de cada lista; a tela traz só os 30 primeiros de cada. */
  upcomingTotal?: number;
  recentTotal?: number;
  error?: string;
};

export type FollowupScreenState = {
  enabled: boolean;
  toggling: boolean;
  config: { steps: FollowupStep[]; stages: Stage[] } | null;
  templates?: FollowupTemplate[];
  loadingTemplates: boolean;
  saving: boolean;
  status: string;
  audit: FollowupAuditState | null;
};

export type FollowupScreenActions = {
  onToggleModule: (enabled: boolean) => void;
  onAddStep: () => void;
  onLoadTemplates: () => void;
  onSave: () => void;
  onRefreshAudit: () => void;
  onChange: () => void;
  keyOf: (step: FollowupStep) => string;
};

const panel = 'flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5';
const secondaryButton = 'min-h-9 px-3 text-[13px]';

/** Tela completa de Follow-up: ativação do módulo, editor de sequência e histórico de envios. */
export function FollowupScreen({
  state,
  actions,
}: {
  state: FollowupScreenState;
  actions: FollowupScreenActions;
}) {
  return (
    <>
      <section id="followupModuleCard" class={panel} aria-labelledby="followupModuleHeading">
        <div class="flex items-start justify-between gap-4">
          <div class="flex flex-col gap-1">
            <h2 id="followupModuleHeading" class="m-0 text-base font-semibold text-pz-ink">
              Follow-up automático
            </h2>
            <p class="m-0 text-sm text-pz-muted">
              Envie mensagens automáticas de acompanhamento no WhatsApp após um atendimento da IA.
              Ao desativar, envios agendados são cancelados.
            </p>
          </div>
          <label class="flex shrink-0 cursor-pointer items-center gap-2.5 pt-0.5">
            <span class="sr-only">Ativar Follow-up neste negócio</span>
            <input
              type="checkbox"
              id="followupModuleToggle"
              role="switch"
              aria-checked={state.enabled}
              class="pz-switch"
              checked={state.enabled}
              disabled={state.toggling}
              onChange={(event) => actions.onToggleModule(event.currentTarget.checked)}
            />
          </label>
        </div>
        <p id="followupModuleStatus" class="m-0 text-[13px] text-pz-muted" role="status" hidden />
      </section>
      <div id="followupWorkspaceContent" class="flex flex-col gap-4" hidden={!state.enabled}>
        <section class={panel} aria-labelledby="followupRulesHeading">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-col gap-1">
              <h2 id="followupRulesHeading" class="m-0 text-base font-semibold text-pz-ink">
                Sequência de follow-up
              </h2>
              <p class={hint}>
                Os envios seguem o horário de Brasília. O tempo de cada passo conta a partir da
                última mensagem confirmada.
              </p>
            </div>
            <Button
              id="followupLoadTemplates"
              class={secondaryButton}
              disabled={state.loadingTemplates}
              onClick={actions.onLoadTemplates}
            >
              Carregar modelos aprovados pela Meta
            </Button>
          </div>
          <form
            id="followupConfigForm"
            class="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              actions.onSave();
            }}
          >
            <div id="followupSteps" class="flex flex-col gap-3">
              {state.config && (
                <FollowupSteps
                  steps={state.config.steps}
                  stages={state.config.stages}
                  templates={state.templates}
                  keyOf={actions.keyOf}
                  onChange={actions.onChange}
                />
              )}
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                id="followupAddStep"
                class={secondaryButton}
                disabled={Boolean(state.config && state.config.steps.length >= 5)}
                onClick={actions.onAddStep}
              >
                Adicionar passo
              </Button>
              <Button type="submit" variant="primary" disabled={state.saving}>
                Salvar sequência
              </Button>
            </div>
          </form>
          <p id="followupStatus" role="status" class="m-0 text-[13px] text-pz-muted empty:hidden">
            {state.status}
          </p>
        </section>
        <section class={panel} aria-labelledby="followupAuditHeading">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 id="followupAuditHeading" class="m-0 text-base font-semibold text-pz-ink">
              Próximos envios e histórico
            </h2>
            <Button id="followupRefresh" class={secondaryButton} onClick={actions.onRefreshAudit}>
              Atualizar histórico
            </Button>
          </div>
          <div id="followupAudit">{state.audit && <FollowupAudit {...state.audit} />}</div>
        </section>
      </div>
    </>
  );
}
