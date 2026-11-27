export const INBOX_BLOCKS_VIEW_HTML = `
<section id="agendaBlocksSection" data-manage-workspace class="pazo-card">
  <div class="pazo-section-head"><div><h3>Horários bloqueados <button type="button" class="pazo-inline-help" aria-label="Para que serve um bloqueio" data-pazo-help="Um bloqueio deixa o período indisponível para novas consultas. Use para almoço, compromissos pessoais ou períodos indisponíveis. O bloqueio reserva o período no calendário.">?</button></h3><p class="pazo-field-hint mt-2">Períodos que a IA não pode oferecer. Horário de Brasília.</p></div><button type="button" onclick="openBlockEditor()" class="pazo-secondary"><i class="fa-solid fa-plus" aria-hidden="true"></i>Bloquear horário</button></div>
  <details id="blockEditor" class="pazo-disclosure" open><summary>Adicionar um bloqueio</summary><div class="pazo-disclosure-content">
    <form id="agendaBlockForm" onsubmit="saveAgendaBlock(event)">
      <input type="hidden" id="blockStart"><input type="hidden" id="blockEnd">
      <div class="pazo-block-layout">
        <label id="blockProfessionalField" data-team-only class="pazo-field" for="blockProfessional">Profissional<select id="blockProfessional" required></select></label>
        <label class="pazo-field" for="blockDate">Dia<input id="blockDate" type="date" required onchange="syncBlockPeriod()"></label>
        <label class="pazo-field" for="blockStartTime">Das<input id="blockStartTime" type="time" required onchange="syncBlockPeriod()"></label>
        <label id="blockEndTimeLabel" class="pazo-field" for="blockEndTime">Até<input id="blockEndTime" type="time" required onchange="syncBlockPeriod()"></label>
        <button class="pazo-primary">Salvar bloqueio</button>
      </div>
      <div class="pazo-block-options"><label><input id="blockMultipleDays" type="checkbox" onchange="syncBlockPeriod()">Termina em outro dia</label></div>
      <div id="blockEndPeriod" hidden class="mt-3 grid grid-cols-2 gap-3 max-w-md">
        <label class="pazo-field" for="blockEndDate">Dia de término<input id="blockEndDate" type="date" disabled onchange="syncBlockPeriod()"></label>
        <label class="pazo-field" for="blockEndDayTime">Até<input id="blockEndDayTime" type="time" disabled onchange="syncBlockPeriod()"></label>
      </div>
      <p id="blockPeriodError" class="pazo-error mt-3" aria-live="polite"></p>
    </form>
  </div></details>
  <div id="agendaBlocksList" class="pazo-block-list" aria-live="polite"></div>
</section>`;
