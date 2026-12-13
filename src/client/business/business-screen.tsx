import { Button, controlClass, cx, PanelSection } from '../components';
import { resolveNichePack } from '../../shared/niche-packs';
import { draftMissing, draftRecommended, joinPt, scheduleOrder } from './business-draft';
import type { BusinessScreenActions, BusinessScreenState } from './business-form-controls';
import { BusinessNicheSections } from './business-niche-section';
import { BusinessOperationSection } from './business-operation-section';
import { BusinessProfileSection } from './business-profile-section';
import { BusinessToolsSection } from './business-tools-section';

export type { BusinessScreenActions, BusinessScreenState };

const PANEL_NAME_HELP =
  'Como este negócio aparece em Meus negócios. Só você e sua equipe veem esse nome.';

function saveStatus({ draft, dirty, error }: BusinessScreenState) {
  if (error) return error;
  const missing = draftMissing(draft);
  if (missing.length)
    return `Para salvar, falta informar ${joinPt(missing.map((item) => item.label))}.`;
  const recommended = draftRecommended(draft);
  if (recommended.length)
    return `Para a IA responder melhor, complete também: ${joinPt(recommended)}.`;
  return dirty ? 'Há alterações ainda não salvas.' : 'Tudo certo por aqui.';
}

function SaveBar({ state, onReload }: { state: BusinessScreenState; onReload?: () => void }) {
  const { saving, error, conflict } = state;
  const status = saveStatus(state);
  return (
    <div
      id="businessSaveBar"
      class="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel p-3 pl-4 shadow-[0_8px_24px_rgba(11,11,15,0.08)]"
    >
      <p
        id="businessSaveStatus"
        role={error ? 'alert' : 'status'}
        class={cx('m-0 min-w-0 flex-1 text-[13px]', error ? 'text-pz-danger' : 'text-pz-muted')}
      >
        {status}
      </p>
      <div class="flex flex-wrap items-center gap-2">
        {conflict && onReload && (
          <Button id="btnReloadBusinessConfig" type="button" variant="secondary" onClick={onReload}>
            Recarregar dados
          </Button>
        )}
        <Button id="btnSaveBusinessConfig" type="submit" variant="primary" disabled={saving}>
          {saving ? 'Salvando…' : 'Salvar configurações'}
        </Button>
      </div>
    </div>
  );
}

/** No envio inválido, focamos o primeiro controle da pergunta correspondente. */
function focusMissingField(form: HTMLFormElement, field: string) {
  const firstControl: Record<string, string> = {
    wsStepHours: 'wsHoursMode',
    trainingSchedule: `trainingDay-${scheduleOrder[0]}`,
    cfgSoloBreakStart: 'cfgSoloBreakStart-hour',
  };
  const name = firstControl[field] ?? field;
  const control = Array.from(form.elements).find(
    (item) => item.id === name || item.getAttribute('name') === name,
  );
  if (control instanceof HTMLElement) {
    control.focus();
    control.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }
}

export function BusinessSettingsScreen({
  state,
  actions,
}: {
  state: BusinessScreenState;
  actions: BusinessScreenActions;
}) {
  const { draft, meta } = state;
  const pack = meta.presetId ? resolveNichePack(meta.presetId, meta.nicheTemplate ?? null) : null;
  return (
    <form
      id="businessConfigForm"
      noValidate
      class="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        actions.onSave((field) => focusMissingField(form, field));
      }}
    >
      <PanelSection title="Nome no painel" help={PANEL_NAME_HELP} data-business-card="panel-name">
        <input
          id="wsEditName"
          aria-label="Nome no painel"
          maxLength={120}
          placeholder="Ex.: Atendimento Principal"
          value={draft.panelName}
          onInput={(event) => actions.onChange({ panelName: event.currentTarget.value })}
          class={cx(controlClass, 'h-11 max-w-md')}
        />
      </PanelSection>
      <BusinessProfileSection state={state} actions={actions} />
      {pack && (
        <BusinessNicheSections
          pack={pack}
          answers={draft.nicheAnswers}
          onChange={(nicheAnswers) => actions.onChange({ nicheAnswers })}
        />
      )}
      <BusinessOperationSection state={state} actions={actions} />
      {meta.presetId === 'link_sales' && draft.team !== 'team' && actions.onAddPerson && (
        <PanelSection
          title="Equipe"
          help="Trabalha com mais alguém neste negócio? Adicione a primeira pessoa para liberar a aba Equipe."
          data-business-card="add-person"
        >
          <div>
            <Button
              id="btnAddFirstPersonFromSettings"
              type="button"
              onClick={(event) => actions.onAddPerson?.(event.currentTarget)}
            >
              Adicionar pessoa
            </Button>
          </div>
        </PanelSection>
      )}
      {actions.onToggleAddon && (
        <BusinessToolsSection
          addons={state.meta.addons ?? []}
          busy={Boolean(state.toolsBusy)}
          onToggleAddon={actions.onToggleAddon}
          onOpenAttendance={() => actions.onOpenAttendance?.()}
          onOpenConnections={() => actions.onOpenConnections?.()}
        />
      )}
      <SaveBar state={state} onReload={actions.onReload} />
    </form>
  );
}
