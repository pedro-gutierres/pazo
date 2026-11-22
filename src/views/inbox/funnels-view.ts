import { funnelBehaviorHtml } from './funnel-behavior-view';
import { FUNNEL_CHANNELS_HTML } from './funnel-channel-view';
import { INBOX_SIMULATION_VIEW_HTML } from './simulation-view';
import { funnelDescriptions, funnelObjectives, funnelTextLimits } from '../../funnel-contract';

export const INBOX_FUNNELS_VIEW_HTML = `
<main id="viewFunnels" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div id="funnelOverview" class="space-y-6">
      ${FUNNEL_CHANNELS_HTML}
      <section id="funnelDirectory" class="space-y-4">
        <div class="pazo-page-heading flex flex-wrap items-center justify-between gap-3">
          <h2 class="text-xl font-bold">Funis cadastrados</h2>
          <button id="createFunnel" type="button" class="pazo-primary">Criar funil</button>
        </div>
        <p id="funnelStatus" class="pazo-field-hint" role="status"></p>
        <div id="funnelNotice" class="pazo-note space-y-2" role="status" hidden></div>
        <ul id="funnelList" class="grid grid-cols-1 md:grid-cols-2 gap-3"></ul>
      </section>
      ${INBOX_SIMULATION_VIEW_HTML}
    </div>
    <section id="funnelEditor" class="max-w-3xl mx-auto space-y-4" hidden>
      <div class="space-y-1">
        <p id="funnelStep" class="pazo-field-hint" aria-live="polite"></p>
        <h2 id="funnelEditorHeading" class="text-xl font-bold" tabindex="-1"></h2>
        <p id="funnelObjectiveSummary" class="pazo-description"></p>
      </div>
      <form id="funnelObjectiveForm" class="space-y-4">
        <fieldset class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <legend class="sr-only">Objetivo do funil</legend>
          ${funnelObjectives.map(key => `<label class="pazo-card flex items-start gap-3 cursor-pointer">
            <input type="radio" name="objective" value="${key}" required class="mt-1">
            <span><strong class="block">${funnelDescriptions[key].label}</strong>
              <span class="pazo-description">${funnelDescriptions[key].summary}</span></span>
          </label>`).join('')}
        </fieldset>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <button type="button" class="pazo-secondary" data-funnel-cancel>Cancelar</button>
          <button type="submit" class="pazo-primary">Continuar</button>
        </div>
      </form>
      <form id="funnelDetailsForm" class="space-y-4" hidden>
        <div class="pazo-card">
          <label class="pazo-field">Nome do funil<input name="name" required maxlength="${funnelTextLimits.name}" autocomplete="off" placeholder="Ex. Avaliação inicial"></label>
        </div>
        <div id="funnelDetailsFields" class="space-y-4"></div>
        ${funnelBehaviorHtml}
        <p id="funnelEditorError" class="pazo-note" role="alert" tabindex="-1" hidden></p>
        <div class="pazo-save-bar flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap gap-3">
            <button id="funnelBack" type="button" class="pazo-secondary">Voltar</button>
            <button type="button" class="pazo-text-button" data-funnel-cancel>Cancelar</button>
          </div>
          <button id="saveFunnel" type="submit" class="pazo-primary">Salvar funil</button>
        </div>
      </form>
    </section>
  </div>
</main>
<dialog id="funnelConfirmDialog" class="pazo-card fixed m-auto w-[calc(100%-2rem)] max-w-lg text-neutral-900 dark:text-white backdrop:bg-black/50" aria-labelledby="funnelConfirmTitle">
  <form method="dialog" class="space-y-4">
    <h2 id="funnelConfirmTitle" class="text-lg font-bold"></h2>
    <p class="pazo-description whitespace-pre-line"></p>
    <div class="flex flex-wrap justify-end gap-3">
      <button value="cancel" class="pazo-secondary" autofocus>Cancelar</button>
      <button value="confirm" class="pazo-primary"></button>
    </div>
  </form>
</dialog>`;
