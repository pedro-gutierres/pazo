import type {
  OAuthIntegrationProvider,
  WorkspaceIntegration,
} from '../../integrations/integrations-contract';
import { MP_ORDER_MINUTES } from '../../integrations/integrations-contract';
import { pz } from '../../shared/pz-classes';
import type { SuggestedIntegration } from '../../shared/vertical-contract';
import { cx } from '../components/cx';
import { SelectControl } from '../components/select';
import type { IntegrationsActions, IntegrationsState } from './integrations-panel';

const providerText: Record<OAuthIntegrationProvider, { name: string; pitch: string }> = {
  mercadopago: {
    name: 'Mercado Pago',
    pitch: 'Receba Pix e cartão sem conferir comprovante.',
  },
  google_calendar: {
    name: 'Google Agenda',
    pitch: 'Veja seus compromissos do Google aqui.',
  },
};

function badge(status: WorkspaceIntegration['status']) {
  if (status === 'connected')
    return { label: 'Conectado', tone: 'bg-pz-success-soft text-pz-success' };
  if (status === 'needs_reconnect')
    return { label: 'Atenção', tone: 'bg-pz-attention-soft text-pz-attention' };
  return { label: 'Não conectado', tone: 'bg-pz-soft text-pz-muted' };
}

function subtitle(item: WorkspaceIntegration) {
  if (item.status === 'needs_reconnect') return 'Precisa entrar de novo na sua conta.';
  if (item.status === 'connected') return item.account ? `Conta ${item.account}` : 'Conta ligada';
  return providerText[item.provider as OAuthIntegrationProvider]?.pitch ?? '';
}

const installmentOptions = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1),
  label: index === 0 ? 'Só à vista' : `Até ${index + 1}x`,
}));

const orderMinuteOptions = MP_ORDER_MINUTES.map((minutes) => ({
  value: String(minutes),
  label: minutes === 60 ? '1 hora' : `${minutes} minutos`,
}));

function MercadoPagoSettings({
  item,
  disabled,
  actions,
}: {
  item: WorkspaceIntegration;
  disabled: boolean;
  actions: IntegrationsActions;
}) {
  const settings = item.settings;
  if (!settings || item.status !== 'connected') return null;
  return (
    <div class="grid gap-3 border-t border-pz-line pt-4 sm:grid-cols-2">
      <div class={pz.field}>
        <span id="mpInstallmentsLabel">Parcelar no cartão</span>
        <SelectControl
          name="max_installments"
          labelledBy="mpInstallmentsLabel"
          value={String(settings.max_installments)}
          disabled={disabled}
          options={installmentOptions}
          onChange={(event) =>
            actions.onSettings({
              ...settings,
              max_installments: Number(event.currentTarget.value) || 1,
            })
          }
        />
      </div>
      <div class={pz.field}>
        <span id="mpOrderMinutesLabel">Link do pedido vale por</span>
        <SelectControl
          name="order_minutes"
          labelledBy="mpOrderMinutesLabel"
          value={String(settings.order_minutes)}
          disabled={disabled}
          options={orderMinuteOptions}
          onChange={(event) => {
            const minutes = MP_ORDER_MINUTES.find(
              (option) => option === Number(event.currentTarget.value),
            );
            if (minutes) actions.onSettings({ ...settings, order_minutes: minutes });
          }}
        />
      </div>
    </div>
  );
}

function IntegrationCard({
  item,
  highlighted,
  busy,
  actions,
}: {
  item: WorkspaceIntegration;
  highlighted: boolean;
  busy: boolean;
  actions: IntegrationsActions;
}) {
  const provider = item.provider as OAuthIntegrationProvider;
  const text = providerText[provider];
  if (!text) return null;
  const state = badge(item.status);
  return (
    <article
      id={`integrationCard-${provider}`}
      data-integration={provider}
      class={cx(pz.panel, 'flex flex-col gap-4', highlighted ? 'p-5' : 'p-4')}
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="m-0 text-sm font-semibold text-pz-ink">{text.name}</h3>
          <p class="m-0 mt-0.5 text-[13px] text-pz-muted">{subtitle(item)}</p>
        </div>
        <span
          class={cx(
            'inline-flex h-[22px] shrink-0 items-center rounded px-2 text-xs font-medium',
            state.tone,
          )}
        >
          {state.label}
        </span>
      </div>
      {provider === 'mercadopago' && (
        <MercadoPagoSettings item={item} disabled={busy} actions={actions} />
      )}
      <div class="flex justify-end gap-2">
        {item.status === 'connected' ? (
          <button
            type="button"
            class={pz.secondary}
            disabled={busy}
            onClick={(event) => actions.onDisconnect(provider, event.currentTarget)}
          >
            Desconectar
          </button>
        ) : (
          <button
            type="button"
            class={highlighted ? pz.primary : pz.secondary}
            disabled={busy}
            onClick={() => actions.onConnect(provider)}
          >
            {item.status === 'needs_reconnect' ? 'Entrar de novo' : `Conectar ${text.name}`}
          </button>
        )}
      </div>
    </article>
  );
}

/** Serviços do tipo de negócio primeiro e em destaque; os outros embaixo, menores. */
export function IntegrationsCards({
  state,
  suggested,
  actions,
}: {
  state: IntegrationsState;
  suggested: readonly SuggestedIntegration[];
  actions: IntegrationsActions;
}) {
  if (!state.integrations.length && !state.notice) return null;
  const rank = (item: WorkspaceIntegration) => {
    const index = suggested.indexOf(item.provider);
    return index < 0 ? suggested.length : index;
  };
  const ordered = [...state.integrations].sort((a, b) => rank(a) - rank(b));
  return (
    <section class="flex flex-col gap-3" aria-labelledby="connectionsIntegrationsHeading">
      <h2 id="connectionsIntegrationsHeading" class="m-0 text-base font-semibold text-pz-ink">
        Outros serviços
      </h2>
      {state.notice && (
        <p id="integrationsNotice" role="status" class={pz.hint}>
          {state.notice}
        </p>
      )}
      <div class="grid gap-3 sm:grid-cols-2">
        {ordered.map((item) => (
          <IntegrationCard
            key={item.provider}
            item={item}
            highlighted={suggested.includes(item.provider)}
            busy={state.busy === item.provider}
            actions={actions}
          />
        ))}
      </div>
    </section>
  );
}
