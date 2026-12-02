import { INBOX_SIMULATION_VIEW_HTML } from './simulation-view';
import { ruleTextLimits } from '../../rules/contract';

export const INBOX_RULES_VIEW_HTML = `
<main id="viewRules" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div id="ruleOverview" class="space-y-6">
      <section id="ruleDirectory" aria-labelledby="ruleDirectoryHeading"></section>
      ${INBOX_SIMULATION_VIEW_HTML}
    </div>
    <section id="ruleEditor" class="max-w-3xl mx-auto space-y-5" aria-labelledby="ruleEditorHeading" hidden>
      <div id="ruleEditorHeaderRoot"></div>
      <form id="ruleObjectiveForm"></form>
      <form id="ruleDetailsForm" class="space-y-4" novalidate hidden>
        <div id="ruleTabsRoot"></div>
        <section id="ruleConfig" role="tabpanel" aria-labelledby="ruleConfigTab" class="space-y-4" tabindex="0">
          <div id="ruleIdentity" class="pazo-rule-section space-y-4">
            <label class="pazo-field">Nome da regra<input name="name" required maxlength="${ruleTextLimits.name}" autocomplete="off" placeholder="Ex. Avaliação inicial" class="w-full max-w-md"></label>
            <div class="pazo-rule-config-objective">
              <div>
                <p class="pazo-field-hint">Objetivo</p>
                <p id="ruleCurrentObjective" class="font-semibold"></p>
              </div>
              <button id="changeRuleObjective" type="button" class="pazo-text-button">Alterar objetivo</button>
            </div>
          </div>
          <div id="ruleDetailsFields"></div>
        </section>
        <section id="ruleReplies" role="tabpanel" aria-labelledby="ruleRepliesTab" class="space-y-6" tabindex="0" hidden></section>
        <section id="ruleBehavior" role="tabpanel" aria-labelledby="ruleBehaviorTab" tabindex="0" hidden></section>
        <section id="ruleKnowledge" role="tabpanel" aria-labelledby="ruleKnowledgeTab" class="space-y-4" tabindex="0" hidden></section>
        <div id="ruleEditorFooterRoot"></div>
      </form>
      <div id="draftSimulationSlot"></div>
    </section>
  </div>
</main>
`;
