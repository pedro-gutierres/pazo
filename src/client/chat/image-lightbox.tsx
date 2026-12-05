import { signal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { PazoIcon } from '../components/pazo-icon';

type Photo = { image: string; download: string };
export const lightboxPhoto = signal<Photo | null>(null);

export function ImageLightbox({ photo, close }: { photo: Photo | null; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const open = Boolean(photo);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      closeButton.current?.focus({ preventScroll: true });
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      id="imageLightboxModal"
      aria-label="Imagem da conversa"
      class="pz-native-modal"
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.currentTarget === event.target) close();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
    >
      {photo && (
        <div class="pz-root font-pz relative flex w-full max-w-4xl flex-col items-center gap-3">
          <div class="flex w-full items-center justify-between gap-3 px-1 text-[13px] text-white">
            <span class="font-semibold">Imagem da conversa</span>
            <div class="flex items-center gap-2">
              <a
                id="lightboxDownloadBtn"
                href={photo.download}
                download
                class="inline-flex min-h-9 items-center rounded-lg bg-white px-3 text-sm font-semibold text-[#0b0b0f] no-underline hover:bg-white/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
              >
                Baixar foto
              </a>
              <button
                type="button"
                ref={closeButton}
                data-close-image-lightbox
                aria-label="Fechar imagem"
                class="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
                onClick={close}
              >
                <PazoIcon name="close" class="h-4 w-4" />
              </button>
            </div>
          </div>
          <img
            id="lightboxImg"
            src={photo.image}
            alt="Foto ampliada"
            class="max-h-[80vh] max-w-full rounded-xl bg-neutral-950 object-contain"
          />
        </div>
      )}
    </dialog>
  );
}
