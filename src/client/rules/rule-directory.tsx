import { type ListedRule, type RuleChannel, ruleDescriptions } from '../../rules/contract';
import { channelNames } from '../../shared/dashboard-navigation';
import { Badge, Button, InstagramIcon, WhatsAppIcon } from '../components';

export type DirectoryState = { rules: ListedRule[]; status: string };

export type DirectoryRefs = {
  createButton: HTMLButtonElement | null;
  ruleButtons: Map<string, HTMLButtonElement>;
};

export type DirectoryActions = {
  onCreate: () => void;
  onOpen: (ruleId: string) => void;
  onDuplicate: (ruleId: string) => void;
};

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function updatedLabel(value?: string) {
  if (!value) return '—';
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T'));
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : '—';
}

function ChannelLine({ channel, enabled, allow_catalog_actions }: RuleChannel) {
  const Icon = channel === 'instagram' ? InstagramIcon : WhatsAppIcon;
  return (
    <li class="flex flex-wrap items-center gap-2 text-sm" data-rule-channel={channel}>
      <span class={channel === 'instagram' ? 'text-pz-instagram' : 'text-pz-whatsapp'}>
        <Icon size={16} />
      </span>
      <span class="font-medium text-pz-ink">{channelNames[channel]}</span>
      <Badge tone={enabled ? 'ai' : 'neutral'} marker>
        {enabled ? 'IA ligada' : 'IA desligada'}
      </Badge>
      {allow_catalog_actions && <Badge tone="attention">Vende fora da regra</Badge>}
    </li>
  );
}

function RuleCard({
  rule,
  actions,
  refs,
}: {
  rule: ListedRule;
  actions: DirectoryActions;
  refs?: DirectoryRefs;
}) {
  return (
    <li
      class="flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-5"
      data-rule-card={rule.id}
    >
      <div class="flex flex-col items-start gap-2">
        <Badge tone="ai">{ruleDescriptions[rule.objective_type].label}</Badge>
        <button
          type="button"
          data-rule-id={rule.id}
          ref={(el) => {
            if (!refs) return;
            if (el) refs.ruleButtons.set(rule.id, el);
            else if (refs.ruleButtons.get(rule.id)?.isConnected === false)
              refs.ruleButtons.delete(rule.id);
          }}
          onClick={() => actions.onOpen(rule.id)}
          class="text-left text-lg font-semibold text-pz-ink underline decoration-transparent underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
        >
          {rule.name}
        </button>
      </div>
      {rule.channels.length ? (
        <ul class="m-0 flex list-none flex-col gap-2 p-0" aria-label="Canais vinculados">
          {rule.channels.map((channel) => (
            <ChannelLine key={channel.channel} {...channel} />
          ))}
        </ul>
      ) : (
        <p class="m-0 text-sm text-pz-muted">Sem canal vinculado</p>
      )}
      <div class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-pz-line pt-3">
        <span class="text-xs font-medium text-pz-muted" data-rule-updated>
          Editada em {updatedLabel(rule.updated_at)}
        </span>
        <Button
          variant="ghost"
          data-duplicate-rule-id={rule.id}
          onClick={() => actions.onDuplicate(rule.id)}
        >
          Duplicar
        </Button>
      </div>
    </li>
  );
}

/** Lista de regras do negócio, em cartões, com a ação de criar. */
export function RuleDirectory({
  state,
  actions,
  refs,
}: {
  state: DirectoryState;
  actions: DirectoryActions;
  refs?: DirectoryRefs;
}) {
  const rules = [...state.rules].sort((a, b) => collator.compare(a.name, b.name));
  return (
    <div class="flex flex-col gap-5">
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div class="flex max-w-2xl flex-col gap-1.5">
          <h2
            id="ruleDirectoryHeading"
            class="m-0 text-[28px] font-semibold leading-tight tracking-tight text-pz-ink"
          >
            Regras
          </h2>
          <p class="m-0 text-base leading-normal text-pz-muted">
            Cada regra diz o que a IA busca na conversa. O canal usa a regra vinculada a ele.
          </p>
        </div>
        <Button
          id="createRule"
          variant="primary"
          buttonRef={(el) => {
            if (refs) refs.createButton = el;
          }}
          onClick={actions.onCreate}
        >
          Criar regra
        </Button>
      </header>
      <p id="ruleStatus" role="status" class="m-0 text-sm text-pz-muted" hidden={!state.status}>
        {state.status}
      </p>
      <ul
        id="ruleList"
        class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4 p-0"
        aria-labelledby="ruleDirectoryHeading"
        hidden={!rules.length}
      >
        {rules.map((rule) => (
          <RuleCard key={rule.id} rule={rule} actions={actions} refs={refs} />
        ))}
      </ul>
    </div>
  );
}
