import { ruleBehaviorHtml } from './rule-behavior-view';
import { INBOX_SIMULATION_VIEW_HTML } from './simulation-view';
import { ruleDescriptions, ruleObjectives, ruleTextLimits } from '../../rules/contract';
import { escapeHtml } from '../../shared/http';

export const INBOX_RULES_VIEW_HTML = `
<main id="viewRules" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div id="ruleOverview" class="space-y-6">
      <section id="ruleDirectory" class="pazo-rule-directory" aria-labelledby="ruleDirectoryHeading">
        <header class="pazo-rule-directory-header">
          <h2 id="ruleDirectoryHeading">Regras cadastradas</h2>
          <button id="createRule" type="button" class="pazo-primary">Criar regra</button>
        </header>
        <p id="ruleStatus" class="pazo-rule-directory-status" role="status" hidden></p>
        <table id="ruleTable" class="pazo-rule-table" role="table" aria-labelledby="ruleDirectoryHeading" hidden>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Regra</th>
              <th scope="col" role="columnheader">Objetivo</th>
              <th scope="col" role="columnheader">Canais</th>
              <th scope="col" role="columnheader">Última edição</th>
            </tr>
          </thead>
          <tbody id="ruleList" role="rowgroup"></tbody>
        </table>
      </section>
      ${INBOX_SIMULATION_VIEW_HTML}
    </div>
    <section id="ruleEditor" class="max-w-3xl mx-auto space-y-5" aria-labelledby="ruleEditorHeading" hidden>
      <div class="pazo-rule-editor-heading">
        <div class="min-w-0">
          <p id="ruleStep" class="pazo-field-hint" hidden></p>
          <h2 id="ruleEditorHeading" tabindex="-1"></h2>
        </div>
        <button id="deleteRule" type="button" class="pazo-text-button" hidden>Excluir regra</button>
      </div>
      <form id="ruleObjectiveForm" class="space-y-4">
        <fieldset class="pazo-rule-objectives" data-pazo-field-group>
          <legend class="sr-only">Objetivo da regra</legend>
          ${ruleObjectives
            .map((key) => {
              const title = ruleDescriptions[key].label;
              const help = escapeHtml(ruleDescriptions[key].summary).replaceAll('\n', '&#10;');
              return `<div class="pazo-rule-objective">
              <label class="flex items-start gap-3 flex-1 min-w-0 cursor-pointer">
                <input type="radio" name="objective" value="${key}" required>
                <strong class="block">${escapeHtml(title)}</strong>
              </label>
              <button type="button" class="pazo-inline-help shrink-0" data-rule-objective-help="${key}" aria-label="Ajuda sobre ${escapeHtml(title.toLocaleLowerCase('pt-BR'))}" data-pazo-help="${help}" data-pazo-help-hover>?</button>
            </div>`;
            })
            .join('')}
        </fieldset>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <button id="cancelRuleObjective" type="button" class="pazo-text-button">Cancelar</button>
          <button id="continueRuleObjective" type="submit" class="pazo-primary">Continuar</button>
        </div>
      </form>
      <form id="ruleDetailsForm" class="space-y-4" novalidate hidden>
        <div class="pazo-rule-tabs" role="tablist" aria-label="Seções da regra">
          <button id="ruleConfigTab" type="button" role="tab" aria-selected="true" aria-controls="ruleConfig">Configuração</button>
          <button id="ruleRepliesTab" type="button" role="tab" aria-selected="false" aria-controls="ruleReplies" tabindex="-1">Dúvidas e objeções</button>
          <button id="ruleBehaviorTab" type="button" role="tab" aria-selected="false" aria-controls="ruleBehavior" tabindex="-1">Como a IA responde</button>
          <button id="ruleKnowledgeTab" type="button" role="tab" aria-selected="false" aria-controls="ruleKnowledge" tabindex="-1">O que a IA sabe</button>
        </div>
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
        ${ruleBehaviorHtml}
        <section id="ruleKnowledge" role="tabpanel" aria-labelledby="ruleKnowledgeTab" class="space-y-4" tabindex="0" hidden></section>
        <p id="ruleEditorError" class="pazo-note" role="alert" tabindex="-1" hidden></p>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap gap-3">
            <button id="ruleBack" type="button" class="pazo-text-button">Voltar</button>
            <button id="cancelRuleDetails" type="button" class="pazo-text-button">Cancelar</button>
          </div>
          <button id="simulateDraftRule" type="button" class="pazo-secondary">Simular rascunho</button>
          <button id="saveRule" type="submit" class="pazo-primary" formnovalidate>Criar regra</button>
        </div>
      </form>
      <div id="draftSimulationSlot"></div>
    </section>
  </div>
</main>
`;
