export const INBOX_ATTENDANCE_BASE_VIEW_HTML = `
<main id="viewAttendanceBase" class="hidden flex-1 overflow-y-auto p-4 lg:p-8 relative">
  <div id="viewAttendanceBaseNoWsGate" class="pazo-no-ws-gate hidden">
    <div class="max-w-md w-full text-center">
      <h2 class="text-xl font-bold text-neutral-900 dark:text-white mb-2">Selecione um negócio para começar</h2>
      <p class="text-xs text-neutral-500 mb-6">Escolha o negócio no seletor do menu lateral para configurar a base de atendimento.</p>
      <button type="button" class="pazo-primary" onclick="openSelectWorkspaceModal()">Selecionar negócio</button>
    </div>
  </div>

  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <div class="pazo-page-heading">
      <div>
        <h2 class="text-xl font-extrabold text-neutral-900 dark:text-white tracking-tight">Base de Atendimento</h2>
        <p class="pazo-description">Defina como a IA deve qualificar contatos, contornar objeções e responder dúvidas frequentes em qualquer canal.</p>
      </div>
    </div>

    <form id="attendanceBaseForm" onsubmit="event.preventDefault(); saveAttendanceBaseConfig();" class="space-y-6">
      ${[
        ['qualification_questions', 'Perguntas de Qualificação', 'A IA coleta as respostas ao longo da conversa, uma pergunta por vez.', 'Adicionar pergunta', 10],
        ['objections', 'Objeções Comuns', 'Defina como a IA deve responder às objeções mais frequentes.', 'Adicionar objeção', 20],
        ['faq_items', 'Base de Conhecimento (Perguntas e Respostas)', 'Cadastre respostas que a IA pode usar no atendimento.', 'Adicionar pergunta', 30],
      ].map(([key, title, hint, action, limit]) => `
        <details class="pazo-training-section" open><summary>${title}</summary><div class="pazo-training-body space-y-3">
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
