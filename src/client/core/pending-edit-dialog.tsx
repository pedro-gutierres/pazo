import { useEffect, useRef } from 'preact/hooks';
import { pz } from '../../shared/pz-classes';
import { Button, cx } from '../components';
import { pendingEditPrompt, type PendingEditPrompt } from './pending-edits';

/** Diálogo de três escolhas exibido antes de sair com edições não salvas. */
export function PendingEditDialog({ prompt }: { prompt: PendingEditPrompt | null }) {
  const stayButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!prompt) return;
    stayButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !prompt.saving) {
        event.preventDefault();
        prompt.resolve('stay');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      if (typeof document !== 'undefined') document.removeEventListener('keydown', onKeyDown);
    };
  }, [prompt]);

  if (!prompt) return null;

  return (
    <div
      id="pendingEditDialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pendingEditTitle"
      aria-describedby="pendingEditDesc"
      class="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget && !prompt.saving) prompt.resolve('stay');
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !prompt.saving) prompt.resolve('stay');
      }}
    >
      <div class={cx(pz.dialogCard, 'max-w-md')}>
        <div class={pz.dialogHead}>
          <h3 id="pendingEditTitle" class={pz.dialogTitle}>
            {prompt.title}
          </h3>
        </div>
        <div class={pz.dialogBody}>
          <p id="pendingEditDesc" class="m-0 text-sm text-pz-muted">
            Há alterações não salvas em <strong>{prompt.sectionLabel}</strong>.
          </p>
          {prompt.error && (
            <p role="alert" class="m-0 text-sm text-pz-danger">
              {prompt.error}
            </p>
          )}
        </div>
        <div class={cx(pz.dialogFoot, 'flex-wrap justify-end gap-2')}>
          <Button
            id="btnPendingEditStay"
            ref={stayButton}
            disabled={prompt.saving}
            onClick={() => prompt.resolve('stay')}
          >
            Continuar aqui
          </Button>
          <Button
            id="btnPendingEditDiscard"
            variant="danger"
            disabled={prompt.saving}
            onClick={() => prompt.resolve('discard')}
          >
            Descartar e sair
          </Button>
          {prompt.canSave && (
            <Button
              id="btnPendingEditSave"
              variant="primary"
              disabled={prompt.saving}
              onClick={() => prompt.resolve('save')}
            >
              {prompt.saving ? 'Salvando…' : 'Salvar e sair'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export { pendingEditPrompt };
