import type { ComponentChildren } from 'preact';
import type { AttendanceObjective } from '../../rules/contract';
import type { PlaybookKey } from './playbook-group';
import {
  type BehaviorPanelActions,
  type BehaviorPanelState,
  RuleBehaviorPanel,
} from './rule-behavior-panel';
import {
  type ConfigActions,
  type ConfigRefs,
  type ConfigState,
  RuleConfigFields,
  RuleIdentity,
} from './rule-config-fields';
import {
  EditorFooter,
  type EditorFooterRefs,
  EditorHeader,
  type EditorHeaderRefs,
  type EditorShellActions,
  type EditorShellState,
  ObjectivePicker,
  RuleTabs,
} from './rule-editor-shell';
import { type KnowledgeState, RuleKnowledgePanel } from './rule-knowledge-panel';

export type RuleEditorScreenState = {
  shell: EditorShellState;
  identity: { objective?: AttendanceObjective; editing: boolean };
  configVisible: boolean;
  configVersion: number;
  config: ConfigState;
  repliesVisible: boolean;
  behavior: BehaviorPanelState;
  knowledge: KnowledgeState | null;
};

export type RuleEditorScreenActions = {
  shell: EditorShellActions;
  config: ConfigActions;
  behavior: BehaviorPanelActions;
  onObjectiveSubmit: () => void;
  onDetailsSubmit: () => void;
  onDetailsDirty: () => void;
  onBehaviorInput: (event: Event) => void;
};

export type RuleEditorScreenRefs = {
  header: EditorHeaderRefs;
  footer: EditorFooterRefs;
  objectiveForm: HTMLFormElement | null;
  detailsForm: HTMLFormElement | null;
  nameInput: HTMLInputElement | null;
  fieldsContainer: HTMLDivElement | null;
  behaviorContainer: HTMLElement | null;
  config: ConfigRefs;
};

export function createConfigRefs(): ConfigRefs {
  return {
    servicePricing: null,
    catalogPicker: null,
    choiceInputs: new Map(),
    guidanceInputs: new Map(),
    attendanceMode: null,
    whatsappPhone: null,
    serviceSelect: null,
    closerInputs: new Map(),
    schedulingPolicy: null,
    escalationRule: null,
  };
}

export function createRuleEditorRefs(): RuleEditorScreenRefs {
  return {
    header: { heading: null, deleteButton: null },
    footer: { error: null },
    objectiveForm: null,
    detailsForm: null,
    nameInput: null,
    fieldsContainer: null,
    behaviorContainer: null,
    config: createConfigRefs(),
  };
}

/** Editor completo de uma regra: passo de objetivo, abas, campos, comportamento e resumo. */
export function RuleEditorScreen({
  state,
  actions,
  refs,
  renderPlaybook,
}: {
  state: RuleEditorScreenState;
  actions: RuleEditorScreenActions;
  refs?: RuleEditorScreenRefs;
  renderPlaybook?: (key: PlaybookKey) => ComponentChildren;
}) {
  return (
    <>
      <EditorHeader state={state.shell} actions={actions.shell} refs={refs?.header} />
      <form
        id="ruleObjectiveForm"
        ref={(el) => {
          if (refs) refs.objectiveForm = el;
        }}
        hidden={state.shell.step !== 1}
        onSubmit={(event) => {
          event.preventDefault();
          actions.onObjectiveSubmit();
        }}
      >
        <ObjectivePicker state={state.shell} actions={actions.shell} />
      </form>
      <form
        id="ruleDetailsForm"
        ref={(el) => {
          if (refs) refs.detailsForm = el;
        }}
        class="space-y-4"
        noValidate
        hidden={state.shell.step !== 2}
        onInput={actions.onDetailsDirty}
        onChange={actions.onDetailsDirty}
        onSubmit={(event) => {
          event.preventDefault();
          actions.onDetailsSubmit();
        }}
      >
        <RuleTabs state={state.shell} actions={actions.shell} />
        <section
          id="ruleConfig"
          role="tabpanel"
          aria-labelledby="ruleConfigTab"
          class="space-y-4"
          hidden={state.shell.section !== 'ruleConfig'}
        >
          <div id="ruleIdentity">
            <RuleIdentity
              objective={state.identity.objective}
              editing={state.identity.editing}
              allowChangeObjective={!state.shell.consultive}
              onChangeObjective={actions.shell.onChangeObjective}
              nameInputRef={(el) => {
                if (refs) refs.nameInput = el;
              }}
            />
          </div>
          <div
            id="ruleDetailsFields"
            ref={(el) => {
              if (refs) refs.fieldsContainer = el;
            }}
          >
            {state.configVisible && (
              <RuleConfigFields
                key={state.configVersion}
                state={state.config}
                actions={actions.config}
                refs={refs?.config}
                renderPlaybook={renderPlaybook}
              />
            )}
          </div>
        </section>
        <section
          id="ruleReplies"
          role="tabpanel"
          aria-labelledby="ruleRepliesTab"
          class="space-y-6"
          hidden={state.shell.section !== 'ruleReplies'}
        >
          {state.repliesVisible && (
            <>
              <div data-playbook-mount="faq_items">{renderPlaybook?.('faq_items')}</div>
              <div data-playbook-mount="objections">{renderPlaybook?.('objections')}</div>
            </>
          )}
        </section>
        <section
          id="ruleBehavior"
          role="tabpanel"
          aria-labelledby="ruleBehaviorTab"
          hidden={state.shell.section !== 'ruleBehavior'}
          ref={(el) => {
            if (refs) refs.behaviorContainer = el;
          }}
          onInput={actions.onBehaviorInput}
        >
          <RuleBehaviorPanel state={state.behavior} actions={actions.behavior} />
        </section>
        <section
          id="ruleKnowledge"
          role="tabpanel"
          aria-labelledby="ruleKnowledgeTab"
          class="space-y-4"
          hidden={state.shell.section !== 'ruleKnowledge'}
        >
          {state.knowledge && <RuleKnowledgePanel state={state.knowledge} />}
        </section>
        <EditorFooter state={state.shell} actions={actions.shell} refs={refs?.footer} />
      </form>
    </>
  );
}
