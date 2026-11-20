export const INBOX_ATTENDANCE_BASE_VIEW_HTML = `
<main id="viewAttendanceBase" class="hidden flex-1 overflow-y-auto p-4 lg:p-8 relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div class="pazo-page-heading">
      <div>
        <h2 class="text-xl font-extrabold text-neutral-900 dark:text-white tracking-tight">Base de Atendimento</h2>
        <p class="pazo-description">Defina como a IA deve qualificar contatos, contornar objeções e responder dúvidas frequentes em qualquer canal.</p>
      </div>
    </div>

    <form id="attendanceBaseForm" onsubmit="event.preventDefault(); saveAttendanceBaseConfig();" class="space-y-6">
      ${[
        ['qualification_questions', 'O que a IA deve perguntar?', 'A IA coleta uma resposta por vez. As perguntas ficam disponíveis para os dois canais.', 'Adicionar pergunta', 10],
        ['objections', 'Como responder a objeções de compra?', 'Cadastre o que a equipe costuma explicar quando há uma objeção.', 'Adicionar objeção', 20],
        ['faq_items', 'Quais dúvidas a IA pode responder?', 'Cadastre respostas que a IA pode usar no atendimento.', 'Adicionar pergunta', 30],
      ].map(([key, title, hint, action, limit]) => `
        <details ${key === 'qualification_questions' ? 'id="attendanceQualificationQuestions"' : ''} class="pazo-training-section" open><summary>${title}</summary><div class="pazo-training-body space-y-3">
          <p class="pazo-field-hint">${hint} Até ${limit} itens.</p>
          <div data-playbook-list="${key}" class="space-y-2"></div>
          <button type="button" class="pazo-secondary" data-playbook-add="${key}">${action}</button>
        </div></details>`).join('')}
      <div class="pazo-save-bar">
        <button type="submit" id="btnSaveAttendanceBase" class="pazo-primary"><span id="btnSaveAttendanceBaseText">Salvar base de atendimento</span></button>
      </div>
    </form>
  </div>
</main>
`;
