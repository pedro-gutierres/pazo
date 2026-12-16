import type { InstagramLogin } from '../../channels/instagram/instagram-connect-contract';
import { pz } from '../../shared/pz-classes';
import { PazoIcon } from '../components/pazo-icon';

export type InstagramSettingsState = {
  status: string;
  notice: string;
  connected: boolean;
  showChoice: boolean;
  logins: InstagramLogin[];
  connectDisabled: boolean;
  busy: boolean;
};

type Props = {
  state: InstagramSettingsState;
  onConnect: (login: InstagramLogin) => void;
  onDisconnect: (opener: HTMLButtonElement) => void;
};

const strong = 'font-semibold text-pz-ink';

export function InstagramSettings({ state, onConnect, onDisconnect }: Props) {
  return (
    <section
      class={`${pz.panel} flex flex-col gap-4 p-5`}
      id="settingsInstagramCard"
      aria-labelledby="settingsInstagramTitle"
    >
      <h2
        id="settingsInstagramTitle"
        class="m-0 flex items-center gap-2 text-base font-semibold text-pz-ink"
      >
        <PazoIcon name="instagram" class="h-5 w-5 text-pz-instagram" />
        Conta profissional do Instagram
      </h2>
      <div class="flex flex-col gap-1">
        <p id="settingsInstagramStatus" class="m-0 text-sm font-semibold text-pz-ink">
          {state.status}
        </p>
        <p id="settingsInstagramNotice" class={`${pz.hint} empty:hidden`} role="status">
          {state.notice}
        </p>
      </div>
      <p class={pz.hint}>
        Após conectar uma conta, veja os requisitos e ative a IA em Atendimento.
      </p>
      <div
        id="settingsInstagramChoice"
        class="flex flex-col gap-3 border-t border-pz-line pt-4"
        hidden={!state.showChoice}
      >
        <p class="m-0 text-sm font-semibold text-pz-ink">
          Sua conta do Instagram está vinculada a uma Página do Facebook?
        </p>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div
            class="flex flex-col gap-2 rounded-lg border border-pz-line p-4"
            id="settingsInstagramFacebookOption"
            hidden={!state.logins.includes('facebook')}
          >
            <button
              type="button"
              id="settingsInstagramConnectFacebook"
              class={pz.primary}
              data-instagram-login="facebook"
              disabled={state.connectDisabled || state.busy}
              onClick={() => onConnect('facebook')}
            >
              Sim · Conectar pelo Facebook
            </button>
            <p class={pz.hint}>
              Na tela da Meta, selecione a conta do Instagram <strong class={strong}>e</strong> a
              Página vinculada. Sem a Página, as mensagens diretas podem não chegar ao Pazo.
            </p>
          </div>
          <div
            class="flex flex-col gap-2 rounded-lg border border-pz-line p-4"
            id="settingsInstagramInstagramOption"
            hidden={!state.logins.includes('instagram')}
          >
            <button
              type="button"
              id="settingsInstagramConnect"
              class={pz.secondary}
              data-instagram-login="instagram"
              disabled={state.connectDisabled || state.busy}
              onClick={() => onConnect('instagram')}
            >
              Não · Conectar pelo Instagram
            </button>
            <p class={pz.hint}>Entre com o login do próprio Instagram.</p>
          </div>
        </div>
        <p class={pz.hint}>
          Não sabe? No app do Instagram, abra seu perfil e toque em{' '}
          <strong class={strong}>Editar perfil</strong>: se houver uma Página, ela aparece no campo{' '}
          <strong class={strong}>Página</strong>.
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          id="settingsInstagramDisconnect"
          class={pz.secondary}
          hidden={!state.connected}
          disabled={state.busy}
          onClick={(event) => onDisconnect(event.currentTarget)}
        >
          Desconectar
        </button>
      </div>
      <p class={pz.hint}>
        A Meta solicita acesso ao perfil profissional e às mensagens diretas que serão atendidas no
        Pazo.
      </p>
    </section>
  );
}
