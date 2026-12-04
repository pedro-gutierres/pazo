// A tela inteira de Conversas é desenhada pelo Preact em #chatRoot (src/client/chat/chat-screen.tsx).
// O <select id="conversationChannel"> fica na moldura porque o roteador o lê ao carregar o núcleo.
export const INBOX_CHAT_VIEW_HTML = `
  <main id="viewChat" class="hidden flex-1 flex overflow-hidden relative w-full">
    <label for="conversationChannel" class="sr-only">Canal</label>
    <select id="conversationChannel" data-native hidden>
      <option value="whatsapp">WhatsApp</option>
      <option value="instagram">Instagram</option>
    </select>
    <div id="chatRoot" class="pazo-view-content pz-root font-pz text-pz-ink flex-1 flex overflow-hidden w-full"></div>
  </main>
`;
