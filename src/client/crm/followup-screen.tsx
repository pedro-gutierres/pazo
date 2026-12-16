import type { FollowupConfig } from '../../crm/crm-contract';
import type { FollowupTemplate } from '../../crm/followup-contract';
import { Button } from '../components';
import type { Stage } from './crm-shared';
import { auditReasons, FollowupAudit, type FollowupAuditState } from './followup-audit-panel';
import {
  delayUnits,
  type FollowupStep,
  FollowupSteps,
  naturalDelayUnit,
  templateKey,
} from './followup-step-editor';

export {
  auditReasons,
  delayUnits,
  FollowupAudit,
  FollowupSteps,
  naturalDelayUnit,
  templateKey,
  type FollowupAuditState,
  type FollowupStep,
};

/** A sequência na tela; passos novos ainda não têm ID nem posição. */
export type FollowupDraft = Partial<Omit<FollowupConfig, 'steps' | 'stages'>> & {
  steps: FollowupStep[];
  stages: Stage[];
};

export type FollowupScreenState = {
  enabled: boolean;
  toggling: boolean;
  config: FollowupDraft | null;
  templates?: FollowupTemplate[];
  loadingTemplates: boolean;
  saving: boolean;
  status: string;
  audit: FollowupAuditState | null;
};

export type FollowupScreenActions = {
  onToggleModule: (enabled: boolean) => void;
  onAddStep: () => void;
  onDestination?: (id: number | null) => void;
  onLoadTemplates: () => void;
  onSave: () => void;
  onRefreshAudit: () => void;
  onChange: () => void;
  keyOf: (step: FollowupStep) => string;
};

const hint = 'm-0 text-[13px] text-pz-muted';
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
  const needsDestination = state.config?.steps.some(
    (step) => step.message_mode === 'meta_template',
  );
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
              disabled={state.loadingTemplates || !state.config?.channelAccountId}
              onClick={actions.onLoadTemplates}
            >
              Carregar modelos aprovados pela Meta
            </Button>
          </div>
          {Boolean(state.config?.destinations?.length || needsDestination) && (
            <label class="grid gap-2 text-sm">
              WhatsApp para modelos aprovados
              <select
                id="followupDestination"
                class="pz-control"
                value={String(state.config?.channelAccountId ?? '')}
                disabled={state.saving}
                onChange={(event) =>
                  actions.onDestination?.(Number(event.currentTarget.value) || null)
                }
              >
                <option value="">Escolher WhatsApp</option>
                {state.config?.destinations?.map(({ id, label }) => (
                  <option key={id} value={String(id)}>
                    {label}
                  </option>
                ))}
              </select>
              <span class={hint}>
                Após 24h, a sequência usa apenas os números da conta empresarial escolhida.
              </span>
            </label>
          )}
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
              <Button
                type="submit"
                variant="primary"
                disabled={
                  state.saving || Boolean(needsDestination && !state.config?.channelAccountId)
                }
              >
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
