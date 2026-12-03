import { icon } from '../../shared/icons';

// A lista de conversas e o histórico são desenhados pelo Preact (src/client/chat/*-view.tsx e
// message-log.tsx). Esta moldura fica no servidor porque o roteador, a sincronização, a prontidão
// e as permissões atualizam diretamente os elementos com id abaixo.
const card = 'rounded-xl border border-pz-line bg-pz-panel p-3.5';
const label = 'mb-1 block text-[12px] font-medium text-pz-muted';
const secondary =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-[13px] font-medium text-pz-ink hover:bg-pz-soft disabled:cursor-not-allowed disabled:opacity-50';
const primary =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-pz-primary bg-pz-primary px-3 text-[13px] font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:cursor-not-allowed disabled:opacity-50';
const notice =
  'hidden rounded-xl bg-pz-attention-soft px-3.5 py-3 text-[13px] text-pz-attention break-words';
const field =
  'w-full rounded-lg border border-pz-control bg-pz-panel px-3 py-2 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft';

const channelButton = (channel: 'whatsapp' | 'instagram', name: string, pressed: boolean) =>
  `<button type="button" data-conversation-channel="${channel}" aria-pressed="${pressed}" class="pz-segment">${icon(channel, 'h-4 w-4')}<span>${name}</span></button>`;

export const INBOX_CHAT_VIEW_HTML = `
  <main id="viewChat" class="hidden flex-1 flex overflow-hidden relative w-full">
    <div class="pazo-view-content pz-root font-pz text-pz-ink flex-1 flex overflow-hidden w-full">
    <aside class="pazo-chat-contacts flex shrink-0 flex-col border-r border-pz-line bg-pz-panel">
      <div class="flex flex-col gap-2.5 border-b border-pz-line p-3">
        <label for="conversationChannel" class="sr-only">Canal</label>
        <select id="conversationChannel" data-native hidden>
          <option value="whatsapp">WhatsApp</option>
          <option value="instagram">Instagram</option>
        </select>
        <div class="pz-segmented" role="group" aria-label="Canal">
          ${channelButton('whatsapp', 'WhatsApp', true)}${channelButton('instagram', 'Instagram', false)}
        </div>
        <div class="relative">
          <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-pz-muted">${icon('search', 'h-4 w-4')}</span>
          <input type="text" id="searchInput" aria-label="Pesquisar conversas" placeholder="Pesquisar conversa ou telefone…"
            class="${field} h-10 pl-9 text-[14px]">
        </div>
        <div hidden aria-hidden="true"><span id="chatCount"></span><span id="sidebarAiGlobalBadge"></span></div>
      </div>
      <div id="conversationList" class="custom-scroll flex-1 overflow-y-auto">
        <p class="m-0 p-8 text-center text-[13px] text-pz-muted" role="status">Sincronizando conversas…</p>
      </div>
      <button type="button" id="loadMoreConversations" hidden class="${secondary} m-3">Carregar mais</button>
    </aside>

    <section class="relative flex min-w-0 flex-1 flex-col">
      <div id="chatHeader" class="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-pz-line bg-pz-panel px-4 py-2">
        <div class="flex min-w-0 items-center gap-3">
          <span id="activeAvatar" class="pz-chat-avatar" aria-hidden="true"><span>?</span></span>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h2 id="activeContactName" class="m-0 truncate text-sm font-semibold leading-tight text-pz-ink">Selecione uma conversa</h2>
              <span id="activeAiBadge" class="hidden"></span>
            </div>
            <p id="activeContactPhone" class="m-0 mt-0.5 truncate text-[12px] tabular-nums text-pz-muted">Nenhum chat selecionado</p>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button id="openChatTracking" type="button" hidden class="${secondary}" aria-label="Detalhes da conversa">
            ${icon('chart', 'h-4 w-4')}<span class="hidden sm:inline">Oportunidade</span>
          </button>
          <div id="brasiliaTimeWidget" title="Horário de Brasília em tempo real (24h) sincronizado com o servidor"
            class="flex select-none items-center gap-2 rounded-lg border border-pz-line bg-pz-soft px-2.5 py-1.5 tabular-nums">
            <span class="h-1.5 w-1.5 shrink-0 rotate-45 rounded-[1px] bg-pz-accent" aria-hidden="true"></span>
            <span id="liveBrasiliaDate" class="hidden text-[12px] text-pz-muted sm:inline">--/--</span>
            <span id="liveBrasiliaClock" class="text-[12px] font-semibold text-pz-ink">--:--:--</span>
            <span class="text-[11px] font-medium text-pz-muted">Brasília</span>
          </div>
          <button id="toggleAiBtn" type="button" class="hidden">
            <span id="toggleAiIcon" class="flex" aria-hidden="true"></span>
            <span id="toggleAiText">Carregando…</span>
          </button>
        </div>
      </div>

      <div id="chatCrucialLockBanner" class="hidden mx-4 mt-3 flex flex-col justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel p-3.5 sm:flex-row sm:items-center">
        <div class="flex items-start gap-2.5">
          <span class="mt-0.5 text-pz-attention-mark">${icon('alert', 'h-4 w-4')}</span>
          <div class="text-[13px]">
            <span id="chatCrucialLockTitle" class="block font-semibold text-pz-ink">A IA precisa conhecer seu negócio</span>
            <p class="m-0 text-pz-muted" id="chatCrucialLockDetails">Preencha as informações essenciais antes de ativar o atendimento.</p>
          </div>
        </div>
        <button type="button" data-chat-nav="business-config" class="${secondary} self-start whitespace-nowrap sm:self-center">Preencher informações</button>
      </div>

      <div id="chatHandoffNotice" class="${notice} mx-4 mt-3" role="status">
        <strong class="mb-0.5 block">Transferido para atendimento humano</strong>
        <span data-handoff-reason></span>
      </div>

      <div id="messagesArea" class="custom-scroll flex flex-1 flex-col gap-3 overflow-y-auto bg-pz-bg p-4 md:p-6"></div>

      <div id="inputBar" class="flex shrink-0 flex-col gap-1.5 border-t border-pz-line bg-pz-panel px-3 py-3 sm:px-4">
        <form id="chatSendForm" class="flex items-center gap-2">
          <input type="text" id="messageInput" disabled aria-label="Mensagem" placeholder="Escreva sua mensagem"
            class="h-11 min-w-0 flex-1 rounded-full border border-pz-control bg-pz-panel px-4 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:opacity-60">
          <button type="button" id="chatAttachButton" hidden disabled aria-label="Anexar foto ou áudio"
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-pz-muted hover:bg-pz-soft hover:text-pz-ink disabled:opacity-40">${icon('paperclip', 'h-[18px] w-[18px]')}</button>
          <input type="file" id="chatAttachInput" hidden accept=".jpg,.jpeg,.png,.aac,.m4a,.wav,image/jpeg,image/png,audio/aac,audio/mp4,audio/wav">
          <button type="submit" id="sendBtn" disabled
            class="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:opacity-40">
            <span class="hidden sm:inline">Enviar</span>${icon('send', 'h-4 w-4')}
          </button>
        </form>
        <p id="chatAttachmentStatus" class="m-0 px-1 text-[13px] text-pz-muted" role="status" hidden></p>
        <p class="m-0 px-1 text-[12px] text-pz-muted">Ao enviar uma mensagem manual, a IA pausa neste contato até você reativar.</p>
      </div>
    </section>

    <aside class="pazo-chat-details shrink-0 flex-col border-l border-pz-line bg-pz-panel p-4">
      <div class="flex flex-col items-center gap-2 border-b border-pz-line pb-4 text-center">
        <span id="sideAvatar" class="pz-chat-avatar pz-chat-avatar-lg" aria-hidden="true"><span>?</span></span>
        <h3 id="sideContactName" class="m-0 max-w-full truncate text-sm font-semibold text-pz-ink">Nenhuma conversa selecionada</h3>
        <p id="sideContactPhone" class="m-0 max-w-full truncate text-[12px] tabular-nums text-pz-muted">-</p>
      </div>

      <p id="chatSideEmpty" class="m-0 py-4 text-center text-[13px] leading-relaxed text-pz-muted">Escolha uma conversa para ver o status da IA, a origem do contato e as vendas registradas.</p>
      <div id="chatSideDetails" hidden class="custom-scroll flex flex-1 flex-col gap-3 overflow-y-auto py-4 text-[13px]">
        <div class="${card}">
          <span class="${label}">Status do atendimento</span>
          <div class="flex items-center justify-between gap-2">
            <span id="sideAiStatusText" class="font-semibold text-pz-ink">Aguardando seleção</span>
            <button id="sideToggleAiBtn" type="button" class="hidden text-[12px] font-semibold text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current">Alterar</button>
          </div>
        </div>

        <div id="sideHandoffNotice" class="${notice}">
          <strong class="mb-0.5 block">Transferido para atendimento humano</strong>
          <span data-handoff-reason></span>
        </div>

        <div id="chatTrackingHome" class="flex flex-col gap-3">
          <section id="chatQualification" hidden class="${card} flex flex-col gap-2" aria-labelledby="chatQualificationHeading">
            <h3 id="chatQualificationHeading" class="m-0 text-[13px] font-semibold text-pz-ink">Qualificação</h3>
            <ul id="chatQualificationItems" class="pz-chat-facts m-0 flex list-none flex-col gap-2 p-0 break-words"></ul>
          </section>
          <section id="chatTrackingCard" hidden class="${card} flex flex-col gap-3" aria-labelledby="chatTrackingHeading">
            <h3 id="chatTrackingHeading" class="m-0 text-[13px] font-semibold text-pz-ink">Origem do contato</h3>
            <dl id="chatAttributionDetails" class="pz-chat-facts m-0 flex flex-col gap-1 break-words"></dl>
            <div id="chatCrmDetail" hidden class="flex flex-col gap-2 border-t border-pz-line pt-3"></div>
            <div id="chatFollowupDetail" hidden class="flex flex-col gap-2 border-t border-pz-line pt-3"></div>
            <div id="chatSales" class="flex flex-col gap-2 border-t border-pz-line pt-3">
              <h4 class="m-0 text-[13px] font-semibold text-pz-ink">Vendas registradas</h4>
              <p id="chatConversionTotal" class="m-0 text-pz-muted"></p>
              <ul id="chatConversionList" class="m-0 flex list-none flex-col gap-2 p-0"></ul>
              <button id="toggleChatConversion" type="button" class="${secondary} self-start" aria-expanded="false" aria-controls="chatConversionForm">Registrar venda (R$)</button>
              <form id="chatConversionForm" hidden class="flex flex-col gap-2.5">
                <label class="flex flex-col gap-1.5 text-[13px] font-medium text-pz-ink">Valor em reais<input name="value" type="number" inputmode="decimal" min="0.01" step="0.01" required class="${field} max-w-[12rem]"></label>
                <label class="flex flex-col gap-1.5 text-[13px] font-medium text-pz-ink">Observação (opcional)<textarea name="notes" maxlength="1000" rows="2" class="${field}"></textarea></label>
                <button type="submit" class="${primary} self-start">Salvar venda</button>
              </form>
              <p id="chatConversionStatus" class="m-0 text-pz-muted" role="status"></p>
            </div>
          </section>
        </div>

        <div class="${card}">
          <span class="${label}">Interesse identificado</span>
          <div id="sideProcedureDetected" class="font-semibold text-pz-ink">Nenhum detectado ainda</div>
        </div>

        <div class="${card}">
          <span class="mb-1 block text-[13px] font-semibold text-pz-ink">Agendamento direto</span>
          <p id="chatDirectScheduleHint" class="m-0 mb-2.5 text-[12px] leading-relaxed text-pz-muted">Crie um agendamento para este contato diretamente na agenda do negócio.</p>
          <button id="btnScheduleThisPatient" type="button" data-agenda-only disabled class="${primary} w-full">
            ${icon('calendar', 'h-4 w-4')}<span>Agendar horário</span>
          </button>
        </div>
      </div>

      <div id="chatSideFooter" hidden class="border-t border-pz-line pt-3 text-center">
        <button id="btnClearChat" type="button" disabled class="inline-flex items-center gap-1.5 text-[13px] font-medium text-pz-danger hover:underline disabled:opacity-30">
          ${icon('trash', 'h-4 w-4')}Excluir histórico desta conversa
        </button>
      </div>
    </aside>
    <dialog id="chatTrackingDialog" class="pazo-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-4" aria-label="Detalhes da conversa">
      <div id="chatTrackingMobile" class="flex flex-col gap-3"></div>
      <form method="dialog" class="mt-3"><button class="${secondary}">Fechar</button></form>
    </dialog>
    </div>
  </main>
`;
