import { useRef } from 'preact/hooks';
import {
  type AttendanceObjective,
  ruleDescriptions,
  ruleObjectives,
  ruleObjectiveSummary,
} from '../../rules/contract';
import { Button, cx, Diamond, HelpButton } from '../components';

export type EditorSection = 'ruleConfig' | 'ruleReplies' | 'ruleBehavior' | 'ruleKnowledge';

export type EditorHeaderRefs = {
  heading: HTMLHeadingElement | null;
  deleteButton: HTMLButtonElement | null;
};

export type EditorFooterRefs = {
  error: HTMLParagraphElement | null;
};

export type EditorShellState = {
  step: 1 | 2;
  editing: boolean;
  consultive?: boolean;
  name: string;
  section: EditorSection;
  showReplies: boolean;
  writing: boolean;
  error: string;
  objective?: AttendanceObjective;
  /** Muda a cada abertura do seletor, para recomeçar a escolha do objetivo. */
  pickerKey: number;
  /** Objetivos que combinam com o que o negócio oferece (Configurações). */
  recommended?: AttendanceObjective[];
  teamStructure?: 'solo' | 'team' | null;
};

export type EditorShellActions = {
  onSection: (section: EditorSection) => void;
  onCancelObjective: () => void;
  onBack: () => void;
  onCancel: () => void;
  onChangeObjective: () => void;
  onSimulate: () => void;
  onDelete: () => void;
};

const sections: { id: EditorSection; tab: string; label: string }[] = [
  { id: 'ruleConfig', tab: 'ruleConfigTab', label: 'Configuração' },
  { id: 'ruleReplies', tab: 'ruleRepliesTab', label: 'Dúvidas e objeções' },
  { id: 'ruleBehavior', tab: 'ruleBehaviorTab', label: 'Como a IA responde' },
  { id: 'ruleKnowledge', tab: 'ruleKnowledgeTab', label: 'O que a IA sabe' },
];

export function EditorHeader({
  state,
  actions,
  refs,
}: {
  state: EditorShellState;
  actions: EditorShellActions;
  refs?: EditorHeaderRefs;
}) {
  const title =
    state.step === 1
      ? state.editing
        ? 'Trocar tipo de atendimento'
        : 'Como a IA deve atender?'
      : state.name || 'Configure a regra';
  return (
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="flex min-w-0 flex-col gap-1">
        <p
          id="ruleStep"
          class="m-0 text-xs font-medium text-pz-muted"
          hidden={state.editing || state.consultive}
        >
          Passo {state.step} de 2
        </p>
        <h2
          id="ruleEditorHeading"
          ref={(el) => {
            if (refs) refs.heading = el;
          }}
          tabindex={-1}
          class="m-0 text-[28px] font-semibold leading-tight tracking-tight text-pz-ink focus:outline-none"
        >
          {title}
        </h2>
      </div>
      <Button
        id="deleteRule"
        variant="danger"
        hidden={!state.editing || state.step !== 2}
        disabled={state.writing}
        buttonRef={(el) => {
          if (refs) refs.deleteButton = el;
        }}
        onClick={actions.onDelete}
      >
        Excluir regra
      </Button>
    </div>
  );
}

export function ObjectivePicker({
  state,
  actions,
}: {
  state: EditorShellState;
  actions: EditorShellActions;
}) {
  return (
    <div class="flex flex-col gap-5" key={state.pickerKey}>
      <fieldset
        class="m-0 grid grid-cols-1 gap-3 border-0 p-0 sm:grid-cols-2"
        data-pazo-field-group
      >
        <legend class="sr-only">Tipo de atendimento</legend>
        {ruleObjectives.map((key) => {
          const title = ruleDescriptions[key].label;
          const recommended = state.recommended?.includes(key);
          return (
            <div
              key={key}
              class="pz-rule-objective relative flex items-center gap-3 rounded-xl border border-pz-line bg-pz-panel p-4 has-[:checked]:border-pz-primary has-[:checked]:bg-pz-soft"
            >
              <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name="objective"
                  value={key}
                  required
                  defaultChecked={state.objective === key}
                  class="h-4 w-4 shrink-0 accent-[var(--pz-primary)]"
                />
                <span class="flex min-w-0 flex-col gap-0.5">
                  <strong class="block min-w-0 text-base font-semibold text-pz-ink">{title}</strong>
                  {recommended && (
                    <span
                      data-rule-objective-recommended
                      class="inline-flex items-center gap-1.5 text-[12px] text-pz-accent"
                    >
                      <Diamond size={5} />
                      Combina com o seu negócio
                    </span>
                  )}
                </span>
              </label>
              <HelpButton
                title={title}
                text={ruleObjectiveSummary(key, state.teamStructure ?? null)}
                data-rule-objective-help={key}
              />
            </div>
          );
        })}
      </fieldset>
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-pz-line pt-4">
        <Button id="cancelRuleObjective" variant="ghost" onClick={actions.onCancelObjective}>
          {state.editing ? 'Voltar' : 'Cancelar'}
        </Button>
        <Button id="continueRuleObjective" type="submit" variant="primary">
          {state.editing ? 'Aplicar tipo' : 'Continuar'}
        </Button>
      </div>
    </div>
  );
}

export function RuleTabs({
  state,
  actions,
}: {
  state: EditorShellState;
  actions: EditorShellActions;
}) {
  const tabRefs = useRef<Partial<Record<EditorSection, HTMLButtonElement | null>>>({});
  const available = sections.filter((item) => item.id !== 'ruleReplies' || state.showReplies);
  const select = (section: EditorSection, focus = false) => {
    actions.onSection(section);
    if (focus) tabRefs.current[section]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const last = available.length - 1;
    const target =
      event.key === 'ArrowLeft'
        ? (index + last) % available.length
        : event.key === 'ArrowRight'
          ? (index + 1) % available.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : -1;
    const nextSection = available[target];
    if (target < 0 || !nextSection) return;
    event.preventDefault();
    select(nextSection.id, true);
  };
  return (
    <>
      <div
        role="tablist"
        aria-label="Seções da regra"
        class="flex flex-wrap gap-1 border-b border-pz-line"
      >
        {sections.map((item) => {
          const selected = state.section === item.id;
          const index = available.findIndex((entry) => entry.id === item.id);
          return (
            <button
              key={item.id}
              id={item.tab}
              ref={(el) => {
                tabRefs.current[item.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={item.id}
              tabindex={selected ? 0 : -1}
              hidden={index < 0}
              onClick={() => select(item.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              class={cx(
                '-mb-px min-h-11 border-b-2 px-3 text-sm font-medium transition-colors',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
                selected
                  ? 'border-pz-accent text-pz-ink'
                  : 'border-transparent text-pz-muted hover:text-pz-ink',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <p id="ruleTabsHint" class="m-0 mt-2 text-[13px] text-pz-muted">
        Só a Configuração é obrigatória. As outras abas deixam a IA mais afiada e podem ficar para
        depois.
      </p>
    </>
  );
}

export function EditorFooter({
  state,
  actions,
  refs,
}: {
  state: EditorShellState;
  actions: EditorShellActions;
  refs?: EditorFooterRefs;
}) {
  return (
    <div class="flex flex-col gap-3">
      <p
        id="ruleEditorError"
        ref={(el) => {
          if (refs) refs.error = el;
        }}
        role="alert"
        tabindex={-1}
        hidden={!state.error}
        class="m-0 rounded-lg bg-pz-danger-soft px-4 py-3 text-sm text-pz-danger focus:outline-none"
      >
        {state.error}
      </p>
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-pz-line pt-4">
        <div class="flex flex-wrap gap-2">
          <Button
            id="ruleBack"
            variant="ghost"
            hidden={state.editing || state.consultive}
            onClick={actions.onBack}
          >
            Voltar
          </Button>
          <Button id="cancelRuleDetails" variant="ghost" onClick={actions.onCancel}>
            Cancelar
          </Button>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button id="simulateDraftRule" onClick={actions.onSimulate}>
            Simular rascunho
          </Button>
          <Button
            id="saveRule"
            type="submit"
            variant="primary"
            formNoValidate
            disabled={state.writing}
          >
            {state.editing ? 'Salvar alterações' : 'Criar regra'}
          </Button>
        </div>
      </div>
    </div>
  );
}
