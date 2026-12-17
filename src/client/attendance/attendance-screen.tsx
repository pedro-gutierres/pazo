import { useState } from 'preact/hooks';
import type { SupportedChannel } from '../../shared/types';
import { channelNames } from '../../shared/dashboard-navigation';
import { pz } from '../../shared/pz-classes';
import { cx, InstagramIcon, WhatsAppIcon } from '../components';
import type { AttendanceSettings } from '../../attendance/profiles/attendance-settings-contract';
import {
  AttendancePreferencesForm,
  type AttendancePreferencesView,
} from './attendance-preferences-form';
import { AttendanceOffersForm, type AttendanceOffersView } from './attendance-offers-form';
import type { AttendanceSelection } from '../../attendance/profiles/attendance-selection-contract';
import type { SecondaryVerticalReadiness } from '../../account/workspace-contract';
import { OrdersAttendanceSection } from '../verticals/orders/orders-attendance-section';
import { QuotesAttendanceSection } from '../verticals/quotes/quotes-attendance-section';
import { type AttendanceReadinessRow, AttendanceReadinessRows } from './attendance-readiness-rows';
import type { BehaviorOverridesPatch } from '../../attendance/profiles/attendance-profile-contract';
import type { ManagedConnection } from '../../channels/core/connection-contract';
import type { AttendanceProfilesState } from './attendance-profiles-state';
import { AttendanceConnectionsPanel } from './attendance-connections-panel';
import { AttendanceProfilesBar, ProfileOverridesEditor } from './attendance-profiles-panel';

export const attendanceChannels = ['whatsapp', 'instagram'] as const;

export type ChannelFormView = {
  status: string;
  loaded: boolean;
  rules: { id: string; name: string }[];
  selected: string;
  hint: string;
  allowCatalog: boolean;
  /** Só o WhatsApp tem a opção de "digitando"; `null` no Instagram. */
  typing: boolean | null;
  canSave: boolean;
};

export type ChannelView = {
  status: { label: string; ready: boolean; pending: boolean };
  operational: { label: string; disabled: boolean; message: string };
  rows: AttendanceReadinessRow[];
  savedRule: string;
  form: ChannelFormView;
};

export const attendanceSections = [
  { id: 'how', label: 'Como atender' },
  { id: 'offers', label: 'Ofertas' },
  { id: 'where', label: 'Onde atende' },
] as const;
export type AttendanceSectionId = (typeof attendanceSections)[number]['id'];

export type AttendanceState = {
  visible: boolean;
  statusText: string;
  selected: SupportedChannel;
  /** Aba interna inicial (quando aberta por atalho/pendência); sem valor abre `where` ou `offers`. */
  section?: AttendanceSectionId;
  offers?: { view: AttendanceOffersView | null; error: string; active?: boolean };
  preferences?: AttendancePreferencesView;
  ordersAttendance?: { isSecondary: boolean; isSolo: boolean };
  /** Negócio que fecha por orçamento: validade, condições, sinal e lembrete. */
  quotesAttendance?: boolean;
  /** Só o Consultivo escolhe uma regra por canal. */
  usesRules?: boolean;
  secondaryReadiness?: readonly SecondaryVerticalReadiness[];
  teamStructure?: 'solo' | 'team' | null;
  profiles?: AttendanceProfilesState;
  channels: Record<SupportedChannel, ChannelView>;
};

export type AttendanceActions = {
  onSelect: (channel: SupportedChannel, focus?: boolean) => void;
  onOperate: (channel: SupportedChannel) => void;
  onRule: (channel: SupportedChannel, ruleId: string) => void;
  onAllowCatalog: (channel: SupportedChannel, allow: boolean) => void;
  onTyping: (enabled: boolean) => void;
  onSave: (channel: SupportedChannel) => void;
  onEditRule: (channel: SupportedChannel) => void;
  onOffersChange?: (selection: AttendanceSelection) => void;
  onOffersSave?: () => void;
  onOpenOffer?: (itemId?: string) => void;
  onPreferencesChange?: (settings: AttendanceSettings) => void;
  onPreferencesSave?: () => void;
  onOrdersSaved?: () => void;
  onOpenTab?: (tab: string) => void;
  onTestAsCustomer?: () => void;
  onSelectProfile?: (profileId: string) => void;
  onCreateProfile?: (input: { name: string; copyFromId?: string }) => Promise<boolean> | undefined;
  onRenameProfile?: (profileId: string, name: string) => Promise<boolean> | undefined;
  onArchiveProfile?: (profileId: string) => Promise<boolean> | undefined;
  onSaveProfileOverrides?: (
    profileId: string,
    overrides: BehaviorOverridesPatch,
  ) => Promise<boolean> | undefined;
  onSwitchBinding?: (input: {
    channelAccountId: number;
    attendanceId: string;
    expectedBindingRevision: number | null;
    expectedConnectionVersion: number;
  }) => Promise<boolean> | undefined;
  onToggleConnectionAi?: (item: ManagedConnection) => Promise<boolean> | undefined;
};

export type AttendanceRefs = {
  tabs: Record<SupportedChannel, HTMLButtonElement | null>;
  operational: Record<SupportedChannel, HTMLButtonElement | null>;
};

const checkLine = 'inline-flex cursor-pointer items-start gap-2.5 text-sm text-pz-ink';
const statusClass =
  'ml-auto inline-flex h-[22px] shrink-0 items-center rounded bg-pz-soft px-2 text-xs font-medium text-pz-muted empty:hidden [&.is-pending]:bg-pz-attention-soft [&.is-pending]:text-pz-attention [&.is-ready]:bg-pz-success-soft [&.is-ready]:text-pz-success';

function catalogHelp(mode: 'solo' | 'team' | null = null) {
  const solo = mode === 'solo';
  const team = mode === 'team';
  return solo
    ? 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para você.'
    : team
      ? 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para a sua equipe.'
      : 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para você ou sua equipe.';
}

export const formId = (channel: SupportedChannel, id: string) =>
  id + (channel === 'instagram' ? '-instagram' : '');

const nextTab: Record<string, (channel: SupportedChannel) => SupportedChannel> = {
  Home: () => 'whatsapp',
  End: () => 'instagram',
  ArrowLeft: (channel) => (channel === 'whatsapp' ? 'instagram' : 'whatsapp'),
  ArrowRight: (channel) => (channel === 'whatsapp' ? 'instagram' : 'whatsapp'),
};

function ChannelForm({
  channel,
  form,
  teamMode,
  sharedOffers,
  actions,
}: {
  channel: SupportedChannel;
  form: ChannelFormView;
  teamMode?: 'solo' | 'team' | null;
  sharedOffers?: boolean;
  actions: AttendanceActions;
}) {
  const id = (name: string) => formId(channel, name);
  if (sharedOffers && form.typing === null) return null;
  return (
    <>
      <p id={id('ruleBindingStatus')} class={pz.hint} role="status" hidden={!form.status}>
        {form.status}
      </p>
      <form
        id={id('ruleBindingForm')}
        class="flex flex-col gap-4 border-t border-pz-line pt-4"
        hidden={!form.loaded}
        onSubmit={(event) => {
          event.preventDefault();
          if (form.canSave) actions.onSave(channel);
        }}
      >
        {!sharedOffers && (
          <div class="flex flex-col gap-2">
            <div class={`${pz.field} max-w-md`}>
              <label for={id('channelRule')}>Regra do canal</label>
              <select
                id={id('channelRule')}
                aria-describedby={id('ruleBindingHint')}
                value={form.selected}
                onChange={(event) => actions.onRule(channel, event.currentTarget.value)}
              >
                {[{ id: '', name: 'Sem regra selecionada' }, ...form.rules].map((rule) => (
                  <option key={rule.id} value={rule.id}>
                    {rule.name}
                  </option>
                ))}
              </select>
            </div>
            <p id={id('ruleBindingHint')} class={pz.hint} aria-live="polite" hidden={!form.hint}>
              {form.hint}
            </p>
            <div class="flex flex-wrap items-center gap-3">
              <button
                type="button"
                data-edit-linked-rule
                class={cx(pz.secondary, !form.selected && 'hidden')}
                hidden={!form.selected}
                onClick={() => actions.onEditRule(channel)}
              >
                Editar regra
              </button>
            </div>
          </div>
        )}
        {!sharedOffers && (
          <div class="flex items-start gap-1.5">
            <label class={checkLine}>
              <input
                id={id('allowCatalogActions')}
                type="checkbox"
                class={`${pz.checkbox} mt-0.5`}
                checked={form.allowCatalog}
                onChange={(event) => actions.onAllowCatalog(channel, event.currentTarget.checked)}
              />{' '}
              Permitir que a IA também venda ou agende itens do catálogo que não estão nesta regra
            </label>
            <button
              type="button"
              class={`${pz.help} mt-0.5`}
              data-allow-catalog-help
              aria-label="Ajuda sobre vendas e agendamentos fora da regra"
              data-pazo-help={catalogHelp(teamMode)}
              data-pazo-help-hover
            >
              ?
            </button>
          </div>
        )}
        {form.typing !== null && (
          <label class={checkLine}>
            <input
              id="whatsAppTypingIndicator"
              type="checkbox"
              class={`${pz.checkbox} mt-0.5`}
              checked={form.typing}
              onChange={(event) => actions.onTyping(event.currentTarget.checked)}
            />{' '}
            Marcar mensagens como lidas e mostrar que a IA está digitando
          </label>
        )}
        <div class="flex justify-end">
          <button
            type="submit"
            id={id('saveRuleBinding')}
            disabled={!form.canSave}
            class={pz.primary}
          >
            Salvar atendimento do canal
          </button>
        </div>
      </form>
    </>
  );
}

/** Atendimento da IA: três abas internas sem desmontar edição e atalho para testar como cliente. */
export function AttendanceScreen({
  state,
  actions,
  refs,
}: {
  state: AttendanceState;
  actions: AttendanceActions;
  refs?: AttendanceRefs;
}) {
  const [activeSection, setActiveSection] = useState<AttendanceSectionId>(state.section ?? 'where');
  const sectionOrder: AttendanceSectionId[] = ['how', 'offers', 'where'];
  const onSectionKey = (current: AttendanceSectionId, key: string) => {
    const idx = sectionOrder.indexOf(current);
    if (key === 'Home') return sectionOrder[0]!;
    if (key === 'End') return sectionOrder[sectionOrder.length - 1]!;
    if (key === 'ArrowRight') return sectionOrder[(idx + 1) % sectionOrder.length]!;
    if (key === 'ArrowLeft')
      return sectionOrder[(idx - 1 + sectionOrder.length) % sectionOrder.length]!;
    return null;
  };
  return (
    <>
      <p id="onboardingStatus" class="sr-only" aria-live="polite">
        {state.statusText}
      </p>
      <section
        id="automaticServiceCard"
        class="flex flex-col gap-4"
        aria-label="Atendimento por canal"
        hidden={!state.visible}
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div
            id="attendanceSectionTabs"
            class="inline-flex flex-wrap gap-1.5 rounded-xl border border-pz-line bg-pz-soft p-1"
            role="tablist"
            aria-label="Seções do atendimento"
          >
            {attendanceSections.map((sec) => {
              const selected = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  id={`attendanceSectionTab-${sec.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`attendanceSectionPanel-${sec.id}`}
                  tabIndex={selected ? 0 : -1}
                  class={cx(
                    'min-h-9 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
                    selected
                      ? 'bg-pz-panel text-pz-ink shadow-xs'
                      : 'text-pz-muted hover:text-pz-ink',
                  )}
                  onClick={() => setActiveSection(sec.id)}
                  onKeyDown={(event) => {
                    const target = onSectionKey(sec.id, event.key);
                    if (!target) return;
                    event.preventDefault();
                    setActiveSection(target);
                  }}
                >
                  {sec.label}
                </button>
              );
            })}
          </div>
          {actions.onTestAsCustomer && (
            <button
              type="button"
              id="btnTestAsCustomer"
              class={pz.secondary}
              onClick={actions.onTestAsCustomer}
            >
              Testar como cliente
            </button>
          )}
        </div>
        {state.profiles &&
          actions.onSelectProfile &&
          actions.onCreateProfile &&
          actions.onRenameProfile &&
          actions.onArchiveProfile && (
            <AttendanceProfilesBar
              state={state.profiles}
              onSelect={actions.onSelectProfile}
              onCreate={actions.onCreateProfile}
              onRename={actions.onRenameProfile}
              onArchive={actions.onArchiveProfile}
            />
          )}
        <div
          id="attendanceSectionPanel-where"
          role="tabpanel"
          aria-labelledby="attendanceSectionTab-where"
          hidden={activeSection !== 'where'}
          class="flex flex-col gap-4"
        >
          <div class="grid grid-cols-2 gap-2" role="tablist" aria-label="Canais de atendimento">
            {attendanceChannels.map((channel) => {
              const active = channel === state.selected;
              const { status } = state.channels[channel];
              const Icon = channel === 'whatsapp' ? WhatsAppIcon : InstagramIcon;
              return (
                <button
                  key={channel}
                  id={channel + 'AttendanceTab'}
                  ref={(el) => {
                    if (refs) refs.tabs[channel] = el;
                  }}
                  class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-pz-line bg-pz-panel px-4 py-3 text-left text-sm font-semibold text-pz-ink transition-colors hover:border-pz-control aria-selected:border-pz-primary aria-selected:ring-1 aria-selected:ring-pz-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
                  type="button"
                  role="tab"
                  data-attendance-tab={channel}
                  data-channel-theme={channel}
                  aria-controls={channel + 'RuleCard'}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => actions.onSelect(channel)}
                  onKeyDown={(event) => {
                    const next = nextTab[event.key];
                    if (!next) return;
                    event.preventDefault();
                    actions.onSelect(next(channel), true);
                  }}
                >
                  <Icon
                    size={16}
                    class={cx(
                      'h-4 w-4 shrink-0',
                      channel === 'whatsapp' ? 'text-pz-whatsapp' : 'text-pz-instagram',
                    )}
                  />
                  <span>{channelNames[channel]}</span>
                  <span
                    id={channel + 'AttendanceStatus'}
                    class={cx(
                      statusClass,
                      status.ready && 'is-ready',
                      status.pending && 'is-pending',
                    )}
                  >
                    {status.label}
                  </span>
                </button>
              );
            })}
          </div>
          {attendanceChannels.map((channel) => {
            const view = state.channels[channel];
            return (
              <div
                key={channel}
                id={channel + 'RuleCard'}
                class="flex flex-col gap-4"
                role="tabpanel"
                aria-labelledby={channel + 'AttendanceTab'}
                hidden={channel !== state.selected}
              >
                <section
                  class={`${pz.panel} flex flex-col gap-4 p-5`}
                  aria-labelledby={channel + 'ChatHeading'}
                >
                  <div class="flex flex-wrap items-start justify-between gap-3">
                    <h3
                      id={channel + 'ChatHeading'}
                      class="m-0 text-base font-semibold text-pz-ink"
                    >
                      {channel === 'whatsapp'
                        ? 'Atendimento no WhatsApp'
                        : 'Atendimento no Instagram Direct'}
                    </h3>
                    <button
                      id={channel + 'OperationalButton'}
                      ref={(el) => {
                        if (refs) refs.operational[channel] = el;
                      }}
                      type="button"
                      class={pz.primary}
                      disabled={view.operational.disabled}
                      onClick={() => actions.onOperate(channel)}
                    >
                      {view.operational.label}
                    </button>
                  </div>
                  <p
                    id={channel + 'OperationalMessage'}
                    class={pz.hint}
                    role="status"
                    hidden={!view.operational.message}
                  >
                    {view.operational.message}
                  </p>
                  <div class="overflow-x-auto rounded-lg border border-pz-line">
                    <table class="w-full table-fixed border-collapse text-[13px] [&_td]:break-words [&_th]:break-words">
                      <caption class="sr-only">
                        Requisitos de atendimento do {channelNames[channel]}
                      </caption>
                      <thead class="border-b border-pz-line bg-pz-soft text-[12px] text-pz-muted">
                        <tr>
                          <th scope="col" class="px-4 py-2.5 text-left font-medium">
                            O que precisa
                          </th>
                          <th scope="col" class="px-4 py-2.5 text-left font-medium">
                            Situação
                          </th>
                        </tr>
                      </thead>
                      <tbody id={channel + 'ReadinessActions'} class="divide-y divide-pz-line">
                        <AttendanceReadinessRows rows={view.rows} />
                      </tbody>
                    </table>
                  </div>
                  <p
                    id={channel + 'SavedRule'}
                    class="m-0 text-sm font-semibold text-pz-ink"
                    hidden={!view.savedRule}
                  >
                    {view.savedRule}
                  </p>
                  <ChannelForm
                    channel={channel}
                    form={view.form}
                    teamMode={state.teamStructure}
                    sharedOffers={Boolean(state.offers) || state.usesRules === false}
                    actions={actions}
                  />
                </section>
              </div>
            );
          })}
          {state.secondaryReadiness?.some((item) => !item.ready) && (
            <section
              id="secondaryReadinessNotice"
              aria-label="Ferramentas em preparação"
              class="flex flex-col gap-2 rounded-xl border border-pz-line bg-pz-soft p-4 text-sm"
            >
              {state.secondaryReadiness
                .filter((item) => !item.ready)
                .map((item) => (
                  <div
                    key={item.addon}
                    data-secondary-readiness={item.addon}
                    class="flex flex-wrap items-center justify-between gap-2"
                  >
                    <p class="m-0 text-pz-ink">
                      <strong>{item.label}:</strong> {item.pending.join(' · ')}. Seu atendimento
                      principal continua funcionando normalmente.
                    </p>
                    {actions.onOpenTab && (
                      <button
                        type="button"
                        class={pz.secondary}
                        onClick={() => actions.onOpenTab?.(item.actionTab)}
                      >
                        Completar
                      </button>
                    )}
                  </div>
                ))}
            </section>
          )}
          {state.profiles?.loaded &&
            state.profiles.connections &&
            actions.onSwitchBinding &&
            actions.onToggleConnectionAi && (
              <AttendanceConnectionsPanel
                connections={state.profiles.connections}
                profiles={state.profiles.profiles}
                busy={state.profiles.busy}
                onSwitchBinding={actions.onSwitchBinding}
                onToggleConnectionAi={actions.onToggleConnectionAi}
                onAddConnection={
                  actions.onOpenTab ? () => actions.onOpenTab?.('conexoes') : undefined
                }
              />
            )}
        </div>
        <div
          id="attendanceSectionPanel-offers"
          role="tabpanel"
          aria-labelledby="attendanceSectionTab-offers"
          hidden={activeSection !== 'offers'}
          class="flex flex-col gap-4"
        >
          {state.ordersAttendance && (
            <OrdersAttendanceSection
              isSolo={state.ordersAttendance.isSolo}
              isSecondary={state.ordersAttendance.isSecondary}
              onSaved={actions.onOrdersSaved}
            />
          )}
          {state.quotesAttendance && <QuotesAttendanceSection onSaved={actions.onOrdersSaved} />}
          {state.offers?.view && actions.onOffersChange && actions.onOffersSave && (
            <AttendanceOffersForm
              key={state.profiles?.activeId}
              view={state.offers.view}
              active={state.offers.active}
              onChange={actions.onOffersChange}
              onSave={actions.onOffersSave}
              onOpenOffer={actions.onOpenOffer}
            />
          )}
          {state.offers?.error && (
            <p role="alert" class={pz.hint}>
              {state.offers.error}
            </p>
          )}
        </div>
        <div
          id="attendanceSectionPanel-how"
          role="tabpanel"
          aria-labelledby="attendanceSectionTab-how"
          hidden={activeSection !== 'how'}
          class="flex flex-col gap-4"
        >
          {state.preferences && actions.onPreferencesChange && actions.onPreferencesSave && (
            <AttendancePreferencesForm
              view={state.preferences}
              onChange={actions.onPreferencesChange}
              onSave={actions.onPreferencesSave}
              onOpenIdentity={
                actions.onOpenTab ? () => actions.onOpenTab?.('workspace-settings') : undefined
              }
            />
          )}
          {state.profiles?.loaded &&
            actions.onSaveProfileOverrides &&
            (() => {
              const activeProfile = state.profiles.profiles.find(
                (p) => p.id === state.profiles!.activeId,
              );
              if (!activeProfile) return null;
              if (
                state.profiles.profiles.length <= 1 &&
                Object.keys(activeProfile.overrides).length === 0
              )
                return null;
              return (
                <ProfileOverridesEditor
                  key={`${activeProfile.id}-${activeProfile.revision}`}
                  profile={activeProfile}
                  busy={state.profiles.busy}
                  onSave={actions.onSaveProfileOverrides}
                />
              );
            })()}
        </div>
      </section>
    </>
  );
}
