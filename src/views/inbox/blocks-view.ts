export const INBOX_BLOCKS_VIEW_HTML = `
<section id="agendaBlocksSection" data-manage-workspace class="pazo-card">
  <div class="pazo-section-head"><div><h3>Horários bloqueados <button type="button" class="pazo-inline-help" aria-label="Para que serve um bloqueio" data-pazo-help="Um bloqueio deixa o período indisponível para novas consultas. Use para almoço, compromissos pessoais ou horários já ocupados em outra agenda. O bloqueio reserva o período no calendário.">?</button></h3><p class="pazo-field-hint mt-2">Períodos que a IA não pode oferecer. Horário de Brasília.</p></div><button type="button" onclick="openBlockEditor()" class="pazo-secondary"><i class="fa-solid fa-plus" aria-hidden="true"></i>Bloquear horário</button></div>
  <details id="blockEditor" class="pazo-disclosure" open><summary>Adicionar um bloqueio</summary><div class="pazo-disclosure-content">
    <form id="agendaBlockForm" onsubmit="saveAgendaBlock(event)">
      <input type="hidden" id="blockStart"><input type="hidden" id="blockEnd">
      <div class="pazo-block-layout">
        <label class="pazo-field" for="blockProfessional">Profissional<select id="blockProfessional" required></select></label>
        <label class="pazo-field" for="blockDate">Dia<input id="blockDate" type="date" required onchange="syncBlockPeriod()"></label>
        <label class="pazo-field" for="blockStartTime">Das<input id="blockStartTime" type="time" required onchange="syncBlockPeriod()"></label>
        <label class="pazo-field" for="blockEndTime">Até<input id="blockEndTime" type="time" required onchange="syncBlockPeriod()"></label>
        <button class="pazo-primary">Salvar bloqueio</button>
      </div>
      <div class="pazo-block-options"><label><input id="blockMultipleDays" type="checkbox" onchange="syncBlockPeriod()">Termina em outro dia</label></div>
      <label id="blockEndDateLabel" class="pazo-field pazo-block-end-date hidden" for="blockEndDate">Dia de término<input id="blockEndDate" type="date" onchange="syncBlockPeriod()"></label>
      <p id="blockPeriodError" class="pazo-error mt-3" aria-live="polite"></p>
    </form>
  </div></details>
  <div id="agendaBlocksList" class="pazo-block-list" aria-live="polite"></div>
  <details class="pazo-disclosure" open><summary>Importar horários de outra agenda</summary><div class="pazo-disclosure-content space-y-3">
    <p class="pazo-description">Use o modelo CSV do Pazo, com profissional, início e fim. Até 40 horários por arquivo. A importação não sincroniza mudanças futuras.</p>
    <button onclick="downloadOccupationTemplate()" class="pazo-text-button">Baixar modelo CSV <span aria-hidden="true">↓</span></button>
    <label class="pazo-field" for="occupationCsv">Arquivo preenchido<input id="occupationCsv" type="file" accept=".csv,text/csv"></label>
    <button id="previewOccupationBtn" onclick="previewOccupationImport()" class="pazo-secondary">Conferir horários</button>
    <div id="occupationImportPreview" class="text-sm space-y-2" aria-live="polite"></div>
    <button id="commitOccupationBtn" disabled onclick="commitOccupationImport()" class="pazo-primary">Confirmar importação</button>
  </div></details>
</section>`;
