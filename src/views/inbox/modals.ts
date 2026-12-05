import { icon } from '../../shared/icons';

export const INBOX_MODALS_HTML = `
  <!-- ======================================================================= -->
  <!-- MODAL: LIGHTBOX DE VISUALIZAÇÃO & DOWNLOAD DE FOTO                      -->
  <!-- ======================================================================= -->
  <dialog id="imageLightboxModal" aria-label="Imagem da conversa" class="pz-native-modal">
    <div class="pz-root font-pz relative flex w-full max-w-4xl flex-col items-center gap-3">
      <div class="flex w-full items-center justify-between gap-3 px-1 text-[13px] text-white">
        <span class="font-semibold">Imagem da conversa</span>
        <div class="flex items-center gap-2">
          <a id="lightboxDownloadBtn" href="#" download class="inline-flex min-h-9 items-center rounded-lg bg-white px-3 text-sm font-semibold text-[#0b0b0f] no-underline hover:bg-white/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent">Baixar foto</a>
          <button type="button" data-close-image-lightbox autofocus aria-label="Fechar imagem" class="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent">${icon('close', 'h-4 w-4')}</button>
        </div>
      </div>
      <img id="lightboxImg" src="" alt="Foto ampliada" class="max-h-[80vh] max-w-full rounded-xl bg-neutral-950 object-contain">
    </div>
  </dialog>

  <!-- Novo agendamento e detalhes do agendamento (Preact em agenda-screen.tsx) -->
  <div id="agendaModalsRoot"></div>

  <!-- Cadastrar ou editar profissional (Preact em professionals-screen.tsx) -->
  <div id="professionalsModalRoot"></div>

  <div id="workspaceDialogRoot"></div>

  <!-- TOAST DE NOTIFICAÇÃO FLUTUANTE -->
  <div id="toastNotification" class="pz-toast font-pz fixed bottom-6 right-6 z-50 flex translate-y-20 transform items-center gap-3 px-4 py-3 text-[13px] font-medium opacity-0 transition-all duration-200">
    <span id="toastIcon" class="pz-toast-icon is-success" aria-hidden="true">${icon('circle-check', 'h-4 w-4')}</span>
    <span id="toastMsg" role="status"></span>
  </div>
`;
