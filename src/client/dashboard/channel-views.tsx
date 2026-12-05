import { PazoIcon } from '../components/pazo-icon';
import { pz } from '../../shared/pz-classes';

// Páginas de conexão dos canais. src/client/whatsapp-connect.ts e instagram-connect.ts
// preenchem os textos e mostram ou escondem os botões pelos ids.
const card = `${pz.panel} flex flex-col gap-4 p-5`;
function ChannelTitle({
  id,
  channel,
  children,
}: {
  id: string;
  channel: 'whatsapp' | 'instagram';
  children: string;
}) {
  const color = channel === 'whatsapp' ? 'text-pz-whatsapp' : 'text-pz-instagram';
  return (
    <h2 id={id} class="m-0 flex items-center gap-2 text-base font-semibold text-pz-ink">
      <PazoIcon name={channel} class={`h-5 w-5 ${color}`} />
      {children}
    </h2>
  );
}
const status = 'm-0 text-sm font-semibold text-pz-ink';
const strong = 'font-semibold text-pz-ink';

export function WhatsappConnectionView({ hidden }: { hidden: boolean }) {
  return (
    <section
      data-dashboard-view
      id="viewSettings"
      class={`${hidden ? 'hidden ' : ''}flex-1 overflow-y-auto relative`}
    >
      <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
        <section class={card} id="settingsWhatsappCard" aria-labelledby="settingsWhatsappTitle">
          <ChannelTitle id="settingsWhatsappTitle" channel="whatsapp">
            Número do WhatsApp
          </ChannelTitle>
          <div class="flex flex-col gap-1">
            <p id="settingsWhatsappStatus" class={status}>
              Verificando conexão…
            </p>
            <p id="settingsWhatsappNotice" class={`${pz.hint} empty:hidden`} role="status"></p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btnLaunchEmbeddedSignup" class={pz.primary} disabled>
              Conectar WhatsApp
            </button>
            <button type="button" id="btnWhatsappPin" class={pz.secondary} hidden>
              Ver PIN de registro
            </button>
            <button type="button" id="btnDisconnectWhatsapp" class={pz.secondary} hidden>
              Desconectar
            </button>
          </div>
          <p id="settingsWhatsappHint" class={pz.hint}>
            Use um número novo ou conecte o número que você já usa no WhatsApp Business.
          </p>
          <p id="settingsWhatsappSync" class={pz.hint} role="status" hidden></p>
          <dialog
            id="whatsappPinDialog"
            class="pz-tracking-dialog pz-root font-pz text-pz-ink w-full max-w-sm rounded-xl border border-pz-line bg-pz-panel p-5"
            aria-labelledby="whatsappPinTitle"
          >
            <div class="flex flex-col gap-4">
              <h3 id="whatsappPinTitle" class="m-0 text-base font-semibold text-pz-ink">
                PIN de registro do WhatsApp
              </h3>
              <form id="whatsappPinForm" class="flex flex-col gap-3">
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
                <button id="whatsappPinSubmit" class={`${pz.primary} self-start`} type="submit">
                  Mostrar PIN
                </button>
              </form>
              <p
                id="whatsappPinResult"
                class="m-0 text-sm text-pz-ink empty:hidden"
                role="status"
              ></p>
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
            hidden
          >
            <h3 class="m-0 text-sm font-semibold text-pz-ink">Envio de teste para a Meta</h3>
            <p id="whatsappReviewDemoHint" class={pz.hint}></p>
            <button type="button" id="btnWhatsAppReviewDemo" class={`${pz.secondary} self-start`}>
              Enviar mensagem de teste
            </button>
            <p
              id="whatsappReviewDemoResult"
              class="m-0 break-all text-sm text-pz-ink"
              role="status"
            ></p>
          </div>
        </section>
      </div>
    </section>
  );
}

export function InstagramConnectionView({ hidden }: { hidden: boolean }) {
  return (
    <section
      data-dashboard-view
      id="viewInstagramSettings"
      class={`${hidden ? 'hidden ' : ''}flex-1 overflow-y-auto relative`}
    >
      <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
        <section class={card} id="settingsInstagramCard" aria-labelledby="settingsInstagramTitle">
          <ChannelTitle id="settingsInstagramTitle" channel="instagram">
            Conta profissional do Instagram
          </ChannelTitle>
          <div class="flex flex-col gap-1">
            <p id="settingsInstagramStatus" class={status}>
              Verificando conexão…
            </p>
            <p id="settingsInstagramNotice" class={`${pz.hint} empty:hidden`} role="status"></p>
          </div>
          <p class={pz.hint}>
            Após conectar uma conta, veja os requisitos e ative a IA em Ativação.
          </p>
          <div
            id="settingsInstagramChoice"
            class="flex flex-col gap-3 border-t border-pz-line pt-4"
            hidden
          >
            <p class={status}>Sua conta do Instagram está vinculada a uma Página do Facebook?</p>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                class="flex flex-col gap-2 rounded-lg border border-pz-line p-4"
                id="settingsInstagramFacebookOption"
              >
                <button
                  type="button"
                  id="settingsInstagramConnectFacebook"
                  class={pz.primary}
                  data-instagram-login="facebook"
                  disabled
                >
                  Sim · Conectar pelo Facebook
                </button>
                <p class={pz.hint}>
                  Na tela da Meta, selecione a conta do Instagram <strong class={strong}>e</strong>{' '}
                  a Página vinculada. Sem a Página, as mensagens diretas podem não chegar ao Pazo.
                </p>
              </div>
              <div
                class="flex flex-col gap-2 rounded-lg border border-pz-line p-4"
                id="settingsInstagramInstagramOption"
              >
                <button
                  type="button"
                  id="settingsInstagramConnect"
                  class={pz.secondary}
                  data-instagram-login="instagram"
                  disabled
                >
                  Não · Conectar pelo Instagram
                </button>
                <p class={pz.hint}>Entre com o login do próprio Instagram.</p>
              </div>
            </div>
            <p class={pz.hint}>
              Não sabe? No app do Instagram, abra seu perfil e toque em{' '}
              <strong class={strong}>Editar perfil</strong>: se houver uma Página, ela aparece no
              campo <strong class={strong}>Página</strong>.
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="settingsInstagramDisconnect" class={pz.secondary} hidden>
              Desconectar
            </button>
          </div>
          <p class={pz.hint}>
            A Meta solicita acesso ao perfil profissional e às mensagens diretas que serão atendidas
            no Pazo.
          </p>
        </section>
      </div>
    </section>
  );
}
