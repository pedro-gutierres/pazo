import { funnelBehaviorHtml } from './funnel-behavior-view';
import { INBOX_SIMULATION_VIEW_HTML } from './simulation-view';
import { funnelDescriptions, funnelObjectives, funnelTextLimits } from '../../funnels/contract';
import { escapeHtml } from '../../shared/http';

export const INBOX_FUNNELS_VIEW_HTML = `
<main id="viewFunnels" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div id="funnelOverview" class="space-y-6">
      <section id="funnelDirectory" class="pazo-funnel-directory" aria-labelledby="funnelDirectoryHeading">
        <header class="pazo-funnel-directory-header">
          <h2 id="funnelDirectoryHeading">Funis cadastrados</h2>
          <button id="createFunnel" type="button" class="pazo-primary">Criar funil</button>
        </header>
        <p id="funnelStatus" class="pazo-funnel-directory-status" role="status" hidden></p>
        <table id="funnelTable" class="pazo-funnel-table" role="table" aria-labelledby="funnelDirectoryHeading" hidden>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Funil</th>
              <th scope="col" role="columnheader">Objetivo</th>
              <th scope="col" role="columnheader">Canais</th>
            </tr>
          </thead>
          <tbody id="funnelList" role="rowgroup"></tbody>
        </table>
      </section>
      ${INBOX_SIMULATION_VIEW_HTML}
    </div>
    <section id="funnelEditor" class="max-w-3xl mx-auto space-y-5" aria-labelledby="funnelEditorHeading" hidden>
      <div class="pazo-funnel-editor-heading">
        <div class="min-w-0">
          <p id="funnelStep" class="pazo-field-hint" hidden></p>
          <h2 id="funnelEditorHeading" tabindex="-1"></h2>
        </div>
        <button id="deleteFunnel" type="button" class="pazo-text-button" hidden>Excluir funil</button>
      </div>
      <form id="funnelObjectiveForm" class="space-y-4">
        <fieldset class="pazo-funnel-objectives" data-pazo-field-group>
          <legend class="sr-only">Objetivo do funil</legend>
          ${funnelObjectives.map(key => {
            const title = funnelDescriptions[key].label;
            const help = escapeHtml(funnelDescriptions[key].summary).replaceAll('\n', '&#10;');
            return `<div class="pazo-funnel-objective">
              <label class="flex items-start gap-3 flex-1 min-w-0 cursor-pointer">
                <input type="radio" name="objective" value="${key}" required>
                <strong class="block">${escapeHtml(title)}</strong>
              </label>
              <button type="button" class="pazo-inline-help shrink-0" data-funnel-objective-help="${key}" aria-label="Ajuda sobre ${escapeHtml(title.toLocaleLowerCase('pt-BR'))}" data-pazo-help="${help}" data-pazo-help-hover>?</button>
            </div>`;
          }).join('')}
        </fieldset>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <button id="cancelFunnelObjective" type="button" class="pazo-text-button">Cancelar</button>
          <button id="continueFunnelObjective" type="submit" class="pazo-primary">Continuar</button>
        </div>
      </form>
      <form id="funnelDetailsForm" class="space-y-4" novalidate hidden>
        <div class="pazo-funnel-tabs" role="tablist" aria-label="Seções do funil">
          <button id="funnelConfigTab" type="button" role="tab" aria-selected="true" aria-controls="funnelConfig">Configuração</button>
          <button id="funnelRepliesTab" type="button" role="tab" aria-selected="false" aria-controls="funnelReplies" tabindex="-1">Dúvidas e objeções</button>
          <button id="funnelBehaviorTab" type="button" role="tab" aria-selected="false" aria-controls="funnelBehavior" tabindex="-1">Como a IA responde</button>
        </div>
        <section id="funnelConfig" role="tabpanel" aria-labelledby="funnelConfigTab" class="space-y-4" tabindex="0">
          <div id="funnelIdentity" class="pazo-funnel-section space-y-4">
            <label class="pazo-field">Nome do funil<input name="name" required maxlength="${funnelTextLimits.name}" autocomplete="off" placeholder="Ex. Avaliação inicial" class="w-full max-w-md"></label>
            <div class="pazo-funnel-config-objective">
              <div>
                <p class="pazo-field-hint">Objetivo</p>
                <p id="funnelCurrentObjective" class="font-semibold"></p>
              </div>
              <button id="changeFunnelObjective" type="button" class="pazo-text-button">Alterar objetivo</button>
            </div>
          </div>
          <div id="funnelDetailsFields"></div>
        </section>
        <section id="funnelReplies" role="tabpanel" aria-labelledby="funnelRepliesTab" class="space-y-6" tabindex="0" hidden></section>
        ${funnelBehaviorHtml}
        <p id="funnelEditorError" class="pazo-note" role="alert" tabindex="-1" hidden></p>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap gap-3">
            <button id="funnelBack" type="button" class="pazo-text-button">Voltar</button>
            <button id="cancelFunnelDetails" type="button" class="pazo-text-button">Cancelar</button>
          </div>
          <button id="saveFunnel" type="submit" class="pazo-primary" formnovalidate>Criar funil</button>
        </div>
      </form>
    </section>
  </div>
</main>
`;
