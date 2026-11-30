import {
  CHAT_AVATAR_CLASS,
  CHAT_HEADER_CLASS,
  CHAT_LOG_CLASS,
  chatComposerHtml,
} from './chat-surface';

export const INBOX_CHAT_VIEW_HTML = `
  <!-- ======================================================================= -->
  <!-- VIEW 1: CENTRAL DE ATENDIMENTO                                         -->
  <!-- ======================================================================= -->
  <main id="viewChat" class="hidden flex-1 flex overflow-hidden relative w-full">
    <div class="pazo-view-content flex-1 flex overflow-hidden w-full">
    <!-- COLUNA 1: LISTA DE CONVERSAS (ESQUERDA) -->
    <aside class="pazo-chat-contacts bg-pazo-panel border-r border-pazo-line flex flex-col shrink-0 transition-colors">

      <!-- BUSCA E FILTRO -->
      <div class="p-3 border-b border-pazo-line bg-pazo-soft/70 space-y-2 transition-colors">
        <label for="conversationChannel" class="pazo-field">Canal</label>
        <select id="conversationChannel">
          <option value="whatsapp">WhatsApp</option>
          <option value="instagram">Instagram</option>
        </select>
        <div class="relative">
          <i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-pazo-muted text-xs" aria-hidden="true"></i>
          <input type="text" id="searchInput" placeholder="Pesquisar conversa ou telefone..."
            class="w-full pl-8 pr-3 py-2 text-xs rounded-xl bg-pazo-panel border border-pazo-control-line text-pazo-text placeholder:text-pazo-muted focus:outline-none transition">
        </div>
        <div class="hidden" style="display: none !important;" aria-hidden="true">
          <span id="chatCount"></span>
          <span id="sidebarAiGlobalBadge"></span>
        </div>
      </div>

      <!-- LISTA SCROLLÁVEL DE CONVERSAS -->
      <div id="conversationList" class="flex-1 overflow-y-auto custom-scroll divide-y divide-pazo-line/60">
        <div class="p-8 text-center text-pazo-muted text-xs">
          <i class="fa-solid fa-circle-notch fa-spin text-base mb-2 block" aria-hidden="true"></i>
          Sincronizando conversas…
        </div>
      </div>

      <button type="button" id="loadMoreConversations" hidden class="p-2 text-xs">Carregar mais</button>
    </aside>

    <!-- COLUNA 2: HISTÓRICO DE MENSAGENS E CHAT (CENTRAL) -->
    <section class="flex-1 flex flex-col relative transition-colors duration-200 min-w-0">

      <!-- SUB-BARRA DA CONVERSA SELECIONADA -->
      <div id="chatHeader" class="${CHAT_HEADER_CLASS}">
        <div class="flex items-center gap-3 min-w-0">
          <div id="activeAvatar" class="${CHAT_AVATAR_CLASS} shrink-0">
            ?
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h2 id="activeContactName" class="text-xs sm:text-sm font-semibold text-pazo-text leading-none truncate">Selecione uma conversa</h2>
              <span id="activeAiBadge" class="hidden text-[11px] font-semibold px-2 py-0.5 rounded-full border"></span>
            </div>
            <p id="activeContactPhone" class="text-[11px] text-pazo-muted mt-1 font-mono truncate">Nenhum chat selecionado</p>
          </div>
        </div>

        <!-- LADO DIREITO: RELÓGIO BRASÍLIA EM TEMPO REAL + BOTÃO DE IA -->
        <div class="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <button id="openChatTracking" type="button" hidden class="pazo-secondary" aria-label="Detalhes da conversa">
            <i class="fa-solid fa-chart-line" aria-hidden="true"></i><span class="hidden sm:inline">Oportunidade</span>
          </button>
          <!-- WIDGET DE DATA E HORA SINCRONIZADA EM TEMPO REAL (BRASÍLIA 24H) -->
          <div id="brasiliaTimeWidget" title="Horário de Brasília em tempo real (24h) sincronizado com o servidor"
            class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-pazo-soft border border-pazo-line select-none">
            <span class="inline-flex rounded-full h-1.5 w-1.5 shrink-0 bg-pazo-accent" aria-hidden="true"></span>
            <div class="flex items-center gap-1.5 leading-none tabular-nums">
              <span id="liveBrasiliaDate" class="hidden sm:inline text-[11px] font-medium text-pazo-muted">--/--</span>
              <span class="hidden sm:inline text-pazo-line">·</span>
              <span id="liveBrasiliaClock" class="text-xs font-semibold font-mono text-pazo-text">--:--:--</span>
              <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-pazo-accent-soft text-pazo-accent shrink-0">DF 24h</span>
            </div>
          </div>

          <!-- BOTÃO DE CONTROLE DA IA (HUMAN TAKEOVER) -->
          <button id="toggleAiBtn" class="hidden text-xs font-semibold px-3 py-1.5 rounded-lg transition items-center gap-1.5">
            <span id="toggleAiIcon"></span>
            <span id="toggleAiText">Carregando…</span>
          </button>
        </div>
      </div>

      <!-- BANNER DE BLOQUEIO POR TREINAMENTO INCOMPLETO -->
      <div id="chatCrucialLockBanner" class="hidden mx-4 mt-2 p-3.5 rounded-xl bg-pazo-panel border border-pazo-line text-pazo-muted flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-start gap-2.5">
          <i class="fa-solid fa-lock text-pazo-danger mt-0.5 text-sm" aria-hidden="true"></i>
          <div class="text-xs space-y-0.5">
            <span id="chatCrucialLockTitle" class="font-semibold block text-pazo-text">A IA precisa conhecer seu negócio</span>
            <p class="text-[11px] text-pazo-muted" id="chatCrucialLockDetails">
              Preencha as informações essenciais antes de ativar o atendimento.
            </p>
          </div>
        </div>
        <button type="button" data-chat-nav="business-config"
          class="pazo-secondary whitespace-nowrap self-start sm:self-center flex items-center gap-1.5">
          <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
          <span>Preencher informações</span>
        </button>
      </div>

      <div id="chatHandoffNotice" class="hidden mx-4 mt-2 rounded-xl border border-pazo-warning-line bg-pazo-warning-soft text-pazo-warning p-3 text-xs break-words" role="status">
        <strong class="block mb-1">Transferido para atendimento humano</strong>
        <span data-handoff-reason></span>
      </div>

      <!-- ÁREA DE MENSAGENS COM SCROLL -->
      <div id="messagesArea" class="${CHAT_LOG_CLASS}">
        <div class="h-full flex flex-col items-center justify-center text-pazo-muted text-xs p-6 text-center">
          <div class="w-14 h-14 rounded-2xl bg-pazo-panel border border-pazo-line flex items-center justify-center text-2xl text-pazo-accent mb-3">
            <i id="chatEmptyChannelIcon" class="fa-brands fa-whatsapp" aria-hidden="true"></i>
          </div>
          <p class="font-medium text-pazo-text mb-1">Selecione um contato na lista ao lado para ver o histórico.</p>
        </div>
      </div>

      <!-- INPUT DA RECEPCIONISTA (RESPOSTA MANUAL) -->
      ${chatComposerHtml({
        bar: 'inputBar',
        form: 'chatSendForm',
        input: 'messageInput',
        attach: 'chatAttachButton',
        file: 'chatAttachInput',
        send: 'sendBtn',
        status: 'chatAttachmentStatus',
        hideAttachment: true,
        accept: '.jpg,.jpeg,.png,.aac,.m4a,.wav,image/jpeg,image/png,audio/aac,audio/mp4,audio/wav',
        attachmentLabel: 'Anexar foto ou áudio',
        footer: `<p class="text-[11px] text-pazo-muted px-1">
          Ao enviar uma mensagem manual, a IA pausa neste contato até você reativar.
        </p>`,
      })}

    </section>

    <!-- COLUNA 3: DETALHES DO CONTATO (DIREITA) -->
    <aside class="pazo-chat-details bg-pazo-panel border-l border-pazo-line flex-col p-4 shrink-0 transition-colors">
      <div class="text-center pb-4 border-b border-pazo-line">
        <div id="sideAvatar" class="w-14 h-14 rounded-full bg-pazo-accent-soft text-pazo-accent flex items-center justify-center font-semibold text-lg uppercase mx-auto mb-2.5 border border-pazo-accent-line">
          ?
        </div>
        <h3 id="sideContactName" class="text-sm font-semibold text-pazo-text truncate">Nenhuma conversa selecionada</h3>
        <p id="sideContactPhone" class="text-xs text-pazo-muted font-mono mt-0.5 truncate">-</p>
      </div>

      <div class="py-4 space-y-3.5 flex-1 overflow-y-auto custom-scroll text-xs">

        <!-- STATUS DA IA -->
        <div class="bg-pazo-soft p-3 rounded-xl border border-pazo-line">
          <span class="text-[11px] font-medium text-pazo-muted block mb-1">Status do atendimento</span>
          <div class="flex items-center justify-between gap-2">
            <span id="sideAiStatusText" class="font-semibold text-pazo-text">Aguardando seleção</span>
            <button id="sideToggleAiBtn" type="button" class="text-[11px] text-pazo-accent font-semibold hover:underline hidden">Alterar</button>
          </div>
        </div>

        <div id="sideHandoffNotice" class="hidden rounded-xl border border-pazo-warning-line bg-pazo-warning-soft text-pazo-warning p-3 break-words">
          <strong class="block mb-1">Transferido para atendimento humano</strong>
          <span data-handoff-reason></span>
        </div>

        <div id="chatTrackingHome" class="space-y-3">
        <section id="chatQualification" hidden class="space-y-2 rounded-xl border border-pazo-line bg-pazo-soft p-3 text-xs" aria-labelledby="chatQualificationHeading">
          <h3 id="chatQualificationHeading" class="font-semibold text-pazo-text">Qualificação</h3>
          <ul id="chatQualificationItems" class="space-y-2 break-words"></ul>
        </section>
          <section id="chatTrackingCard" hidden class="space-y-3 rounded-xl border border-pazo-line bg-pazo-soft p-3 text-xs" aria-labelledby="chatTrackingHeading">
            <h3 id="chatTrackingHeading" class="text-xs font-semibold text-pazo-text">Origem do tráfego</h3>
            <dl id="chatAttributionDetails" class="space-y-1 break-words"></dl>
            <div id="chatCrmDetail" hidden class="space-y-2 border-t border-pazo-line pt-3"></div>
            <div id="chatFollowupDetail" hidden class="space-y-2 border-t border-pazo-line pt-3"></div>
            <div id="chatSales" class="space-y-2 border-t border-pazo-line pt-3">
              <h4 class="font-semibold text-pazo-text">Vendas registradas</h4>
              <p id="chatConversionTotal"></p>
              <ul id="chatConversionList" class="space-y-2"></ul>
              <button id="toggleChatConversion" type="button" class="pazo-secondary" aria-expanded="false" aria-controls="chatConversionForm">Registrar conversão / venda (R$)</button>
              <form id="chatConversionForm" hidden class="space-y-2">
                <label class="pazo-field">Valor em reais<input name="value" type="number" inputmode="decimal" min="0.01" step="0.01" required class="w-full max-w-[12rem]"></label>
                <label class="pazo-field">Observação (opcional)<textarea name="notes" maxlength="1000" rows="2"></textarea></label>
                <button type="submit" class="pazo-primary">Salvar venda</button>
              </form>
              <p id="chatConversionStatus" role="status"></p>
            </div>
          </section>
        </div>

        <!-- PROCEDIMENTO DE INTERESSE DETECTADO -->
        <div class="bg-pazo-soft p-3 rounded-xl border border-pazo-line">
          <span class="text-[11px] font-medium text-pazo-muted block mb-1">Interesse identificado</span>
          <div id="sideProcedureDetected" class="font-semibold text-pazo-text">
            Nenhum detectado ainda
          </div>
        </div>

        <!-- AÇÃO DIRETA: AGENDAR CONSULTA -->
        <div class="bg-pazo-accent-soft p-3.5 rounded-xl border border-pazo-accent-line">
          <span class="text-[11px] font-semibold text-pazo-accent block mb-1">Agendamento direto</span>
          <p id="chatDirectScheduleHint" class="text-[11px] text-pazo-muted mb-2.5 leading-relaxed">Crie um agendamento para este contato diretamente na agenda do negócio.</p>
          <button id="btnScheduleThisPatient" type="button" data-agenda-only disabled
            class="w-full py-2 px-3 rounded-lg pazo-filled disabled:opacity-50 font-semibold text-xs flex items-center justify-center gap-1.5 transition">
            <i class="fa-regular fa-calendar-plus" aria-hidden="true"></i>
            <span>Agendar horário</span>
          </button>
        </div>

      </div>

      <div class="pt-3 border-t border-pazo-line text-center">
        <button id="btnClearChat" type="button" disabled
          class="text-xs text-pazo-danger hover:underline disabled:opacity-30 font-medium transition">
          <i class="fa-regular fa-trash-can mr-1" aria-hidden="true"></i>Excluir histórico desta conversa
        </button>
      </div>
    </aside>
    <dialog id="chatTrackingDialog" class="pazo-tracking-dialog pazo-card space-y-3" aria-label="Detalhes da conversa">
      <div id="chatTrackingMobile" class="space-y-3"></div>
      <form method="dialog"><button class="pazo-secondary">Fechar</button></form>
    </dialog>
    </div>

  </main>
`;
