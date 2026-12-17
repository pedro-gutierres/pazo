import type {
  OAuthIntegrationProvider,
  WorkspaceIntegration,
} from '../../integrations/integrations-contract';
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
    pitch: 'Seus compromissos do Google fecham horários aqui, e cada horário marcado vai para lá.',
  },
};

function badge(status: WorkspaceIntegration['status']) {
  if (status === 'connected')
    return { label: 'Conectado', tone: 'bg-pz-success-soft text-pz-success' };
  if (status === 'needs_reconnect')
    return { label: 'Atenção', tone: 'bg-pz-attention-soft text-pz-attention' };
  return { label: 'Não conectado', tone: 'bg-pz-soft text-pz-muted' };
}

/**
 * De quem é a ligação que o cartão mostra. Google com uma pessoa só: a agenda dela, a não ser
 * que a agenda geral do negócio já esteja ligada (ela segue à vista para poder desconectar).
 * Com duas ou mais, cada pessoa conecta em Equipe e o cartão cuida da agenda geral.
 */
function cardTarget(item: WorkspaceIntegration) {
  const people = item.provider === 'google_calendar' ? (item.people ?? []) : [];
  if (people.length >= 2) return { view: item, personId: null, general: true };
  if (people.length && item.status !== 'disconnected')
    return { view: item, personId: null, general: false };
  const person = people[0];
  if (!person) return { view: item, personId: undefined, general: false };
  return {
    view: { ...item, status: person.status, account: person.account },
    personId: person.person_id,
    general: false,
  };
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
    </div>
  );
}

export function IntegrationCard({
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
  const target = cardTarget(item);
  const view = target.view;
  const state = badge(view.status);
  const connectLabel =
    view.status === 'needs_reconnect'
      ? 'Entrar de novo'
      : target.general
        ? 'Ligar a agenda geral do negócio'
        : `Conectar ${text.name}`;
  return (
    <article
      id={`integrationCard-${provider}`}
      data-integration={provider}
      class={cx(pz.panel, 'flex flex-col gap-4', highlighted ? 'p-5' : 'p-4')}
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="m-0 text-sm font-semibold text-pz-ink">{text.name}</h3>
          <p class="m-0 mt-0.5 text-[13px] text-pz-muted">{subtitle(view)}</p>
          {target.general && (
            <p class="m-0 mt-1 text-[13px] text-pz-muted">
              Cada pessoa conecta a própria agenda em Equipe.
            </p>
          )}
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
        {view.status === 'connected' ? (
          <button
            type="button"
            class={pz.secondary}
            disabled={busy}
            onClick={(event) =>
              actions.onDisconnect(provider, event.currentTarget, target.personId)
            }
          >
            Desconectar
          </button>
        ) : (
          <button
            type="button"
            class={highlighted ? pz.primary : pz.secondary}
            disabled={busy}
            onClick={() => actions.onConnect(provider, target.personId)}
          >
            {connectLabel}
          </button>
        )}
      </div>
    </article>
  );
}

/**
 * Serviços do tipo de negócio primeiro e em destaque; os outros embaixo, menores. O Mercado Pago
 * fica em Configurações → Recebimentos.
 */
export function IntegrationsCards({
  state,
  suggested,
  actions,
}: {
  state: IntegrationsState;
  suggested: readonly SuggestedIntegration[];
  actions: IntegrationsActions;
}) {
  const items = state.integrations.filter((item) => item.provider !== 'mercadopago');
  const notice = state.noticeProvider === 'mercadopago' ? '' : state.notice;
  if (!items.length && !notice) return null;
  const rank = (item: WorkspaceIntegration) => {
    const index = suggested.indexOf(item.provider);
    return index < 0 ? suggested.length : index;
  };
  const ordered = [...items].sort((a, b) => rank(a) - rank(b));
  return (
    <section class="flex flex-col gap-3" aria-labelledby="connectionsIntegrationsHeading">
      <h2 id="connectionsIntegrationsHeading" class="m-0 text-base font-semibold text-pz-ink">
        Outros serviços
      </h2>
      {notice && (
        <p id="integrationsNotice" role="status" class={pz.hint}>
          {notice}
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
