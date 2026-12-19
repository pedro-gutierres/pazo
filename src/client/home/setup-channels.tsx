import { useState } from 'preact/hooks';
import type { SetupChannelChoice } from '../../app/workspace/workspace-setup-contract';
import type { InstagramLogin } from '../../channels/instagram/instagram-connect-contract';
import type { SupportedChannel } from '../../shared/types';
import type { InstagramSettingsState } from '../channels/instagram-settings';
import type { WhatsAppSettingsState } from '../channels/whatsapp-settings';
import { Button, cx, InstagramIcon, WhatsAppIcon } from '../components';
import { Reveal } from './setup-fields';

// Primeiro passo: por onde os clientes falam com o negócio, e a conexão de cada um.

export type SetupChannelState = {
  whatsapp: Pick<
    WhatsAppSettingsState,
    'connectLabel' | 'connectDisabled' | 'busy' | 'notice' | 'connected' | 'pending'
  >;
  instagram: Pick<InstagramSettingsState, 'connectDisabled' | 'busy' | 'notice' | 'logins'>;
};

export type SetupChannelActions = {
  onChoice: (choice: SetupChannelChoice) => void;
  onConnectWhatsApp: () => void;
  onConnectInstagram: (login: InstagramLogin) => void;
};

const CHOICES = [
  { choice: 'whatsapp', label: 'Só WhatsApp' },
  { choice: 'instagram', label: 'Só Instagram' },
  { choice: 'both', label: 'Os dois' },
] as const;

function ChannelRow({
  channel,
  account,
  notice,
  disabled,
  label,
  onConnect,
}: {
  channel: SupportedChannel;
  account: string | null;
  notice: string;
  disabled: boolean;
  label: string;
  onConnect: () => void;
}) {
  const Icon = channel === 'whatsapp' ? WhatsAppIcon : InstagramIcon;
  return (
    <li
      data-setup-channel={channel}
      class="flex flex-wrap items-center gap-3.5 rounded-[14px] bg-pz-soft px-4 py-3.5"
    >
      <Icon
        size={26}
        label=""
        class={cx('shrink-0', channel === 'whatsapp' ? 'text-pz-whatsapp' : 'text-pz-instagram')}
      />
      <div class="min-w-0 flex-1">
        <p class="m-0 text-[15px] font-semibold text-pz-ink">
          {channel === 'whatsapp' ? 'WhatsApp' : 'Instagram'}
        </p>
        <p class="m-0 text-[13px] text-pz-muted empty:hidden" role="status">
          {account ? (account === 'Conectado' ? account : `${account}, conectado`) : notice}
        </p>
      </div>
      {!account && (
        <Button
          variant="primary"
          class="max-sm:w-full"
          data-setup-connect={channel}
          disabled={disabled}
          onClick={onConnect}
        >
          {label}
        </Button>
      )}
    </li>
  );
}

export function ChannelFields({
  choice,
  accounts,
  state,
  actions,
}: {
  choice: SetupChannelChoice | null;
  accounts: { whatsapp: string | null; instagram: string | null };
  state: SetupChannelState;
  actions: SetupChannelActions;
}) {
  const [asking, setAsking] = useState(false);
  const { whatsapp, instagram } = state;
  const showWhatsApp = choice === 'whatsapp' || choice === 'both';
  const showInstagram = choice === 'instagram' || choice === 'both';
  const connectInstagram = () => {
    const [only] = instagram.logins;
    if (instagram.logins.length === 1 && only) actions.onConnectInstagram(only);
    else setAsking(true);
  };
  return (
    <>
      <div class="grid gap-3 md:grid-cols-3">
        {CHOICES.map((entry) => (
          <button
            key={entry.choice}
            type="button"
            data-setup-choice={entry.choice}
            aria-pressed={choice === entry.choice}
            onClick={() => actions.onChoice(entry.choice)}
            class={cx(
              'flex items-center gap-3.5 rounded-2xl border-0 p-4 text-left text-[17px] font-semibold transition-colors duration-200',
              'md:min-h-[132px] md:flex-col md:items-start md:justify-between md:px-5 md:py-[18px]',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
              choice === entry.choice
                ? 'bg-pz-ink text-pz-on-primary'
                : 'bg-pz-soft text-pz-ink hover:bg-pz-line',
            )}
          >
            <span class="flex min-w-[68px] gap-2" aria-hidden="true">
              {entry.choice !== 'instagram' && <WhatsAppIcon size={30} label="" />}
              {entry.choice !== 'whatsapp' && <InstagramIcon size={30} label="" />}
            </span>
            {entry.label}
          </button>
        ))}
      </div>
      <Reveal open={choice !== null}>
        <ul class="m-0 flex list-none flex-col gap-2.5 p-0">
          {showWhatsApp && (
            <ChannelRow
              channel="whatsapp"
              account={accounts.whatsapp}
              notice={whatsapp.notice}
              disabled={whatsapp.connectDisabled}
              label={
                whatsapp.busy
                  ? 'Abrindo…'
                  : whatsapp.pending
                    ? 'Continuar conexão'
                    : whatsapp.connectLabel.startsWith('Reconectar')
                      ? 'Reconectar'
                      : 'Conectar'
              }
              onConnect={actions.onConnectWhatsApp}
            />
          )}
          {showInstagram && (
            <ChannelRow
              channel="instagram"
              account={accounts.instagram}
              notice={instagram.notice}
              disabled={instagram.connectDisabled || instagram.busy}
              label={instagram.busy ? 'Abrindo…' : 'Conectar'}
              onConnect={connectInstagram}
            />
          )}
        </ul>
      </Reveal>
      <Reveal open={asking && showInstagram && !accounts.instagram}>
        <div data-setup-instagram-login class="flex flex-col gap-3">
          <h3 class="m-0 text-[17px] font-semibold leading-snug text-pz-ink">
            Seu Instagram está ligado a uma Página do Facebook?
          </h3>
          <div class="flex flex-wrap gap-2">
            <Button
              data-setup-login="facebook"
              disabled={instagram.busy}
              onClick={() => actions.onConnectInstagram('facebook')}
            >
              Sim, entrar pelo Facebook
            </Button>
            <Button
              data-setup-login="instagram"
              disabled={instagram.busy}
              onClick={() => actions.onConnectInstagram('instagram')}
            >
              Não, entrar pelo Instagram
            </Button>
          </div>
          <p class="m-0 text-[13px] text-pz-muted">
            Não sabe? No app do Instagram, toque em Editar perfil e veja o campo Página. Se tiver
            uma, escolha ela também na tela da Meta.
          </p>
        </div>
      </Reveal>
    </>
  );
}
