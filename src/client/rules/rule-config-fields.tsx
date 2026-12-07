import type { ComponentChildren } from 'preact';
import type { AttendanceObjective } from '../../rules/contract';
import { ruleDescriptions, ruleTextLimits as limits } from '../../rules/contract';
import {
  Button,
  Card,
  controlClass,
  cx,
  FieldShell,
  InputField,
  PanelSection,
  SelectField,
} from '../components';
import type { PlaybookKey } from './playbook-group';
import {
  type CatalogChoice,
  type CatalogView,
  type ConfigActions,
  type ConfigRefs,
  type ConfigState,
  type MeetingView,
  QualifySections,
  type ServiceCondition,
  SupportSections,
  type TeamCopy,
} from './rule-objective-sections';

export type {
  CatalogChoice,
  CatalogView,
  ConfigActions,
  ConfigRefs,
  ConfigState,
  MeetingView,
  ServiceCondition,
  TeamCopy,
};

/** Nome da regra e objetivo atual. */
export function RuleIdentity({
  objective,
  editing,
  allowChangeObjective,
  onChangeObjective,
  nameInputRef,
}: {
  objective?: AttendanceObjective;
  editing: boolean;
  allowChangeObjective: boolean;
  onChangeObjective: () => void;
  nameInputRef?: (el: HTMLInputElement | null) => void;
}) {
  return (
    <Card>
      <InputField
        id="ruleName"
        name="name"
        label="Nome da regra"
        required
        maxLength={limits.name}
        autoComplete="off"
        placeholder="Ex. Avaliação inicial"
        inputClass="max-w-md"
        inputRef={nameInputRef}
      />
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-pz-line pt-3.5">
        <div class="flex flex-col gap-0.5">
          <span class="text-[13px] text-pz-muted">Tipo de atendimento</span>
          <p id="ruleCurrentObjective" class="m-0 text-[15px] font-semibold text-pz-ink">
            {objective ? ruleDescriptions[objective].label : ''}
          </p>
        </div>
        <Button
          id="changeRuleObjective"
          variant="ghost"
          hidden={!editing || !allowChangeObjective}
          onClick={onChangeObjective}
        >
          Trocar tipo
        </Button>
      </div>
    </Card>
  );
}

function CatalogPicker({
  state,
  actions,
  refs,
}: {
  state: ConfigState;
  actions: ConfigActions;
  refs?: ConfigRefs;
}) {
  const service = state.objective === 'booking';
  const { catalog } = state;
  const names = new Map(catalog.choices.map((item) => [item.id, item.name]));
  return (
    <fieldset
      data-catalog-picker
      ref={(el) => {
        if (refs) refs.catalogPicker = el;
      }}
      class="m-0 flex min-w-0 flex-col gap-2 border-0 p-0 focus:outline-none"
      tabIndex={-1}
      aria-label="Itens do catálogo"
    >
      {catalog.status === 'loading' && (
        <p class="m-0 text-sm text-pz-muted">Carregando catálogo…</p>
      )}
      {catalog.status === 'error' && <p class="m-0 text-sm text-pz-danger">{catalog.message}</p>}
      {catalog.status === 'ready' &&
        (catalog.choices.length ? (
          <>
            <ul class="m-0 flex list-none flex-col gap-2 p-0">
              {catalog.choices.map((item) => {
                const checked = state.checked.includes(item.id);
                return (
                  <li
                    key={item.id}
                    class={cx(
                      'flex flex-col gap-3 rounded-lg border px-3.5 py-3',
                      checked ? 'border-pz-primary bg-pz-soft' : 'border-pz-line',
                    )}
                  >
                    <label class="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        data-catalog-choice
                        value={item.id}
                        defaultChecked={checked}
                        ref={(el) => {
                          if (!refs) return;
                          if (el) refs.choiceInputs.set(item.id, el);
                          else if (refs.choiceInputs.get(item.id)?.isConnected === false)
                            refs.choiceInputs.delete(item.id);
                        }}
                        onChange={(event) => actions.onChoice(item.id, event.currentTarget.checked)}
                        class="mt-0.5 h-4 w-4 shrink-0 accent-[var(--pz-primary)]"
                      />
                      <span class="flex min-w-0 flex-col gap-0.5">
                        <strong class="text-[15px] font-semibold text-pz-ink">{item.name}</strong>
                        {item.details && (
                          <small class="text-[13px] text-pz-muted">{item.details}</small>
                        )}
                      </span>
                    </label>
                    {!service && (
                      <FieldShell
                        id={`ruleGuidance-${item.id}`}
                        label="Quando oferecer (opcional)"
                        hidden={!checked}
                        data-catalog-item-instructions
                      >
                        <textarea
                          id={`ruleGuidance-${item.id}`}
                          data-catalog-guidance
                          maxLength={limits.guidance}
                          rows={2}
                          defaultValue={state.guidance[item.id] ?? ''}
                          ref={(el) => {
                            if (!refs) return;
                            if (el) refs.guidanceInputs.set(item.id, el);
                            else if (refs.guidanceInputs.get(item.id)?.isConnected === false)
                              refs.guidanceInputs.delete(item.id);
                          }}
                          class={cx(controlClass, 'py-2.5 leading-relaxed')}
                        />
                      </FieldShell>
                    )}
                  </li>
                );
              })}
            </ul>
            <div
              data-catalog-order
              class="mt-2 flex flex-col gap-1.5"
              hidden={state.order.length < 2}
            >
              {state.order.length >= 2 && (
                <>
                  <p class="m-0 text-[13px] font-semibold text-pz-muted">
                    Ordem de preferência para a IA oferecer
                  </p>
                  {state.order.map((id, index) => {
                    const label = names.get(id) ?? id;
                    return (
                      <div
                        key={id}
                        class="flex items-center justify-between gap-2 rounded-lg border border-pz-line px-3 py-1.5 text-sm"
                      >
                        <span>
                          <strong class="font-semibold text-pz-accent">{`${index + 1}º`}</strong>{' '}
                          {label}
                        </span>
                        <span class="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            class="h-8 min-h-0 px-2"
                            data-order-move="-1"
                            data-order-id={id}
                            aria-label={`Subir ${label}`}
                            disabled={index === 0}
                            onClick={() => actions.onMove(id, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            variant="ghost"
                            class="h-8 min-h-0 px-2"
                            data-order-move="1"
                            data-order-id={id}
                            aria-label={`Descer ${label}`}
                            disabled={index === state.order.length - 1}
                            onClick={() => actions.onMove(id, 1)}
                          >
                            ↓
                          </Button>
                        </span>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </>
        ) : (
          <p class="m-0 text-sm text-pz-muted">
            {service
              ? 'Nenhum serviço desse tipo no catálogo ainda. Cadastre um para ele aparecer aqui.'
              : 'Nenhum produto pronto no catálogo ainda. Cadastre um para ele aparecer aqui.'}
          </p>
        ))}
      {catalog.status === 'ready' && catalog.canCreate && (
        <div>
          <Button data-catalog-new="" onClick={() => actions.onCreateItem()}>
            {`Cadastrar ${service ? 'serviço' : 'produto'}`}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function CatalogSection({
  state,
  actions,
  refs,
}: {
  state: ConfigState;
  actions: ConfigActions;
  refs?: ConfigRefs;
}) {
  const service = state.objective === 'booking';
  return (
    <PanelSection
      title={
        service
          ? 'Quais serviços serão oferecidos nesta regra?'
          : 'Quais produtos serão oferecidos?'
      }
    >
      {service && (
        <div class="grid sm:grid-cols-2">
          <SelectField
            id="ruleServicePricing"
            label="Tipo de serviço"
            value={state.condition}
            selectRef={(el) => {
              if (refs) refs.servicePricing = el;
            }}
            onChange={(event) => actions.onCondition(event.currentTarget.value as ServiceCondition)}
            options={[
              { value: 'paid', label: 'Pagos' },
              { value: 'free', label: 'Gratuitos (ex.: avaliação)' },
              { value: 'both', label: 'Pagos e gratuitos' },
            ]}
          />
        </div>
      )}
      <CatalogPicker state={state} actions={actions} refs={refs} />
    </PanelSection>
  );
}

/** Campos da aba "Configuração" específicos do objetivo da regra. */
export function RuleConfigFields({
  state,
  actions,
  refs,
  renderPlaybook,
}: {
  state: ConfigState;
  actions: ConfigActions;
  refs?: ConfigRefs;
  renderPlaybook?: (key: PlaybookKey) => ComponentChildren;
}) {
  return (
    <div class="flex flex-col gap-4">
      {(state.objective === 'booking' || state.objective === 'sales') && (
        <CatalogSection state={state} actions={actions} refs={refs} />
      )}
      {state.objective === 'qualification' && (
        <QualifySections
          state={state}
          actions={actions}
          refs={refs}
          renderPlaybook={renderPlaybook}
        />
      )}
      {state.objective === 'support' && (
        <SupportSections refs={refs} renderPlaybook={renderPlaybook} />
      )}
    </div>
  );
}
