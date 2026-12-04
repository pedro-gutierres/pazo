import { INBOX_SIMULATION_VIEW_HTML } from './simulation-view';

export const INBOX_RULES_VIEW_HTML = `
<main id="viewRules" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div id="ruleOverview" class="space-y-6">
      <section id="ruleDirectory" aria-labelledby="ruleDirectoryHeading"></section>
      ${INBOX_SIMULATION_VIEW_HTML}
    </div>
    <section id="ruleEditor" class="max-w-3xl mx-auto space-y-5" aria-labelledby="ruleEditorHeading" hidden>
      <div id="ruleEditorRoot" class="space-y-5"></div>
      <div id="draftSimulationSlot"></div>
    </section>
  </div>
</main>
`;
