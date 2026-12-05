import { useLayoutEffect, useRef } from 'preact/hooks';
import { pz } from '../../shared/pz-classes';
import { PazoIcon } from '../components/pazo-icon';

export type WhatsAppSettingsState = {
  connection: string;
  notice: string;
  connectLabel: string;
  connectDisabled: boolean;
  connected: boolean;
  pending: boolean;
  busy: boolean;
  canDisconnect: boolean;
  canRevealPin: boolean;
  sync: string;
  demoRecipientEnd: string;
  demoPending: boolean;
  demoResult: string;
  pinOpen: boolean;
  pinPending: boolean;
  pinNotice: string;
};

type Props = {
  state: WhatsAppSettingsState;
  onConnect: () => void;
  onDisconnect: (opener: HTMLButtonElement) => void;
  onOpenPin: () => void;
  onClosePin: () => void;
  onPinPassword: (password: string) => void;
  onDemo: () => void;
};

export function WhatsAppSettings({ state, ...actions }: Props) {
  const pinDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = pinDialog.current;
    if (!dialog) return;
    if (state.pinOpen && !dialog.open) dialog.showModal();
    if (!state.pinOpen && dialog.open) dialog.close();
  }, [state.pinOpen]);
  return (
    <section
      class={`${pz.panel} flex flex-col gap-4 p-5`}
      id="settingsWhatsappCard"
      aria-labelledby="settingsWhatsappTitle"
    >
      <h2
        id="settingsWhatsappTitle"
        class="m-0 flex items-center gap-2 text-base font-semibold text-pz-ink"
      >
        <PazoIcon name="whatsapp" class="h-5 w-5 text-pz-whatsapp" />
        Número do WhatsApp
      </h2>
      <div class="flex flex-col gap-1">
        <p id="settingsWhatsappStatus" class="m-0 text-sm font-semibold text-pz-ink">
          {state.connection}
        </p>
        <p id="settingsWhatsappNotice" class={`${pz.hint} empty:hidden`} role="status">
          {state.notice}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          id="btnLaunchEmbeddedSignup"
          class={pz.primary}
          hidden={state.connected && !state.pending}
          disabled={state.connectDisabled}
          onClick={actions.onConnect}
        >
          {state.connectLabel}
        </button>
        <button
          type="button"
          id="btnWhatsappPin"
          class={pz.secondary}
          hidden={!state.canRevealPin}
          disabled={state.busy}
          onClick={actions.onOpenPin}
        >
          Ver PIN de registro
        </button>
        <button
          type="button"
          id="btnDisconnectWhatsapp"
          class={pz.secondary}
          hidden={!state.canDisconnect}
          disabled={state.busy}
          onClick={(event) => actions.onDisconnect(event.currentTarget)}
        >
          Desconectar
        </button>
      </div>
      <p id="settingsWhatsappHint" class={pz.hint} hidden={state.connected}>
        Use um número novo ou conecte o número que você já usa no WhatsApp Business.
      </p>
      <p id="settingsWhatsappSync" class={pz.hint} role="status" hidden={!state.sync}>
        {state.sync}
      </p>
      <dialog
        ref={pinDialog}
        id="whatsappPinDialog"
        class="pz-tracking-dialog pz-root font-pz text-pz-ink w-full max-w-sm rounded-xl border border-pz-line bg-pz-panel p-5"
        aria-labelledby="whatsappPinTitle"
        onClose={actions.onClosePin}
      >
        <div class="flex flex-col gap-4">
          <h3 id="whatsappPinTitle" class="m-0 text-base font-semibold text-pz-ink">
            PIN de registro do WhatsApp
          </h3>
          <form
            id="whatsappPinForm"
            class="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!event.currentTarget.checkValidity() || state.pinPending) return;
              const password = new FormData(event.currentTarget).get('currentPassword');
              event.currentTarget.reset();
              if (typeof password === 'string') actions.onPinPassword(password);
            }}
          >
            <p class={pz.hint}>Confirme sua senha para ver o PIN deste número.</p>
            <div class={pz.field}>
              <label for="whatsappPinPassword">Senha atual</label>
              <input
                class={pz.control}
                id="whatsappPinPassword"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </div>
            <button
              id="whatsappPinSubmit"
              class={`${pz.primary} self-start`}
              type="submit"
              disabled={state.pinPending}
            >
              Mostrar PIN
            </button>
          </form>
          <p id="whatsappPinResult" class="m-0 text-sm text-pz-ink empty:hidden" role="status">
            {state.pinNotice}
          </p>
          <form method="dialog" class="flex justify-end border-t border-pz-line pt-4">
            <button type="submit" class={pz.secondary}>
              Fechar
            </button>
          </form>
        </div>
      </dialog>
      <div
        id="whatsappReviewDemo"
        class="flex flex-col gap-2 border-t border-pz-line pt-4"
        hidden={!state.demoRecipientEnd}
      >
        <h3 class="m-0 text-sm font-semibold text-pz-ink">Envio de teste para a Meta</h3>
        <p id="whatsappReviewDemoHint" class={pz.hint}>
          Envia o modelo Olá, Mundo pelo número de teste da Meta para o WhatsApp final{' '}
          {state.demoRecipientEnd}.
        </p>
        <button
          type="button"
          id="btnWhatsAppReviewDemo"
          class={`${pz.secondary} self-start`}
          disabled={state.demoPending}
          onClick={actions.onDemo}
        >
          Enviar mensagem de teste
        </button>
        <p id="whatsappReviewDemoResult" class="m-0 break-all text-sm text-pz-ink" role="status">
          {state.demoResult}
        </p>
      </div>
    </section>
  );
}
