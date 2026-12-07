import { useState } from 'preact/hooks';
import { Button, controlClass, cx, FieldShell, SelectControl } from '../components';
import type { Stage } from './crm-shared';

const sources = [
  { value: '', label: 'Todas' },
  { value: 'meta_ctwa', label: 'Anúncio no WhatsApp' },
  { value: 'meta_instagram', label: 'Anúncio no Instagram' },
  { value: 'text_rule', label: 'Frase de campanha' },
  { value: 'organic', label: 'Orgânica' },
  { value: 'unattributed', label: 'Sem atribuição' },
];

export type PipelineFilterValues = {
  search: string;
  tag: string;
  source: string;
  from: string;
  to: string;
};

/** Filtros controlados do Funil. */
export function PipelineFilters({
  tags,
  values,
  tracking,
  onChange,
  onSubmit,
}: {
  tags: { id: string; name: string }[];
  values: PipelineFilterValues;
  tracking: boolean;
  onChange: (patch: Partial<PipelineFilterValues>) => void;
  onSubmit: () => void;
}) {
  return (
    <form
      id="crmFilters"
      aria-label="Filtros do funil"
      class="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <FieldShell id="crm-filter-search" label="Buscar">
        <input
          id="crm-filter-search"
          name="search"
          type="search"
          maxLength={120}
          placeholder="Nome ou telefone"
          value={values.search}
          onInput={(event) => onChange({ search: event.currentTarget.value })}
          class={cx(controlClass, 'h-11')}
        />
      </FieldShell>
      <FieldShell id="crm-filter-tag" label="Tag">
        <SelectControl
          id="crm-filter-tag"
          name="tag"
          labelledBy="crm-filter-tag-label"
          value={tags.some((item) => item.id === values.tag) ? values.tag : ''}
          onChange={(event) => onChange({ tag: event.currentTarget.value })}
          options={[
            { value: '', label: 'Todas' },
            ...tags.map((item) => ({ value: item.id, label: item.name })),
          ]}
        />
      </FieldShell>
      <FieldShell id="crm-filter-source" label="Origem" hidden={!tracking} data-crm-source-filter>
        <SelectControl
          id="crm-filter-source"
          name="source"
          labelledBy="crm-filter-source-label"
          value={values.source}
          onChange={(event) => onChange({ source: event.currentTarget.value })}
          options={sources}
        />
      </FieldShell>
      <FieldShell id="crm-filter-from" label="Entrada a partir de">
        <input
          id="crm-filter-from"
          name="from"
          type="date"
          value={values.from}
          onInput={(event) => onChange({ from: event.currentTarget.value })}
          class={cx(controlClass, 'h-11')}
        />
      </FieldShell>
      <FieldShell id="crm-filter-to" label="Entrada até">
        <input
          id="crm-filter-to"
          name="to"
          type="date"
          value={values.to}
          onInput={(event) => onChange({ to: event.currentTarget.value })}
          class={cx(controlClass, 'h-11')}
        />
      </FieldShell>
      <Button type="submit" variant="primary" class="h-11">
        Filtrar
      </Button>
    </form>
  );
}

function Status({ text }: { text: string }) {
  return (
    <p role="status" class="m-0 text-[13px] text-pz-danger" hidden={!text}>
      {text}
    </p>
  );
}

const kinds = [
  { value: 'open', label: 'Aberto' },
  { value: 'won', label: 'Ganho' },
  { value: 'lost', label: 'Perdido' },
];

/** Nomes, tipos, cores e ordem dos estágios do Funil. */
export function StageManager({
  stages,
  onSave,
}: {
  stages: Stage[];
  onSave: (draft: Stage[], targets: Record<string, string>) => Promise<void>;
}) {
  const [draft, setDraft] = useState(() => stages.map((stage) => ({ ...stage })));
  const [removed, setRemoved] = useState<Stage[]>([]);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const change = (index: number, patch: Partial<Stage>) =>
    setDraft((list) => list.map((stage, at) => (at === index ? { ...stage, ...patch } : stage)));
  const exclusive = (
    index: number,
    prop: 'is_default_initial' | 'is_system_qualifying' | 'is_system_booking',
    on: boolean,
  ) =>
    setDraft((list) => list.map((stage, at) => ({ ...stage, [prop]: at === index && on ? 1 : 0 })));
  const move = (index: number, offset: number) =>
    setDraft((list) => {
      const targetIndex = index + offset;
      const current = list[index];
      const target = list[targetIndex];
      if (!current || !target) return list;
      const next = [...list];
      next[index] = target;
      next[targetIndex] = current;
      return next;
    });

  const submit = async (event: Event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave(draft, targets);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form class="flex flex-col gap-3" onSubmit={submit}>
      <ol class="m-0 flex list-none flex-col gap-2.5 p-0">
        {draft.map((stage, index) => {
          const id = `crm-stage-${index}`;
          return (
            <li
              key={stage.id || `new-${index}`}
              class="flex flex-col gap-3 rounded-xl border border-pz-line p-3.5"
            >
              <div class="grid grid-cols-[1fr_auto] gap-3 sm:grid-cols-[1fr_10rem_auto]">
                <FieldShell id={`${id}-name`} label="Nome">
                  <input
                    id={`${id}-name`}
                    required
                    maxLength={70}
                    value={stage.name}
                    onInput={(event) => change(index, { name: event.currentTarget.value })}
                    class={cx(controlClass, 'h-11')}
                  />
                </FieldShell>
                <FieldShell
                  id={`${id}-kind`}
                  label="Tipo"
                  class="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto"
                >
                  <SelectControl
                    id={`${id}-kind`}
                    labelledBy={`${id}-kind-label`}
                    disabled={Boolean(stage.id)}
                    value={stage.kind}
                    onChange={(event) => {
                      const kind = event.currentTarget.value as Stage['kind'];
                      change(
                        index,
                        kind === 'open'
                          ? { kind }
                          : {
                              kind,
                              is_default_initial: 0,
                              is_system_qualifying: 0,
                              is_system_booking: 0,
                            },
                      );
                    }}
                    options={kinds}
                  />
                </FieldShell>
                <FieldShell id={`${id}-color`} label="Cor">
                  <input
                    id={`${id}-color`}
                    type="color"
                    value={stage.color}
                    onInput={(event) => change(index, { color: event.currentTarget.value })}
                    class="h-11 w-14 cursor-pointer rounded-lg border border-pz-control bg-pz-panel p-1"
                  />
                </FieldShell>
              </div>
              {stage.kind === 'open' && (
                <div class="flex flex-wrap gap-x-5 gap-y-2">
                  {(
                    [
                      ['Estágio inicial', 'is_default_initial'],
                      ['Estágio de qualificação', 'is_system_qualifying'],
                      ['Estágio de agendamento', 'is_system_booking'],
                    ] as const
                  ).map(([label, prop]) => (
                    <label
                      key={prop}
                      class="flex cursor-pointer items-center gap-2 text-sm text-pz-ink"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(stage[prop])}
                        onChange={(event) => exclusive(index, prop, event.currentTarget.checked)}
                        class="h-4 w-4 accent-[var(--pz-primary)]"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              )}
              <div class="flex flex-wrap gap-2">
                <Button
                  class="min-h-8 px-3 text-[13px]"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  Subir
                </Button>
                <Button
                  class="min-h-8 px-3 text-[13px]"
                  disabled={index === draft.length - 1}
                  onClick={() => move(index, 1)}
                >
                  Descer
                </Button>
                <Button
                  variant="danger"
                  class="min-h-8 px-3 text-[13px]"
                  onClick={() => {
                    setDraft((list) => list.filter((_, at) => at !== index));
                    if (stage.id) setRemoved((list) => [...list, stage]);
                  }}
                >
                  Remover
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      {removed.map((stage) => (
        <FieldShell key={stage.id} id={`crm-target-${stage.id}`} label={'Destino de ' + stage.name}>
          <SelectControl
            id={`crm-target-${stage.id}`}
            labelledBy={`crm-target-${stage.id}-label`}
            value={targets[stage.id] || ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setTargets((all) => ({ ...all, [stage.id]: value }));
            }}
            options={[
              { value: '', label: 'Sem destino, se estiver vazio' },
              ...draft
                .filter((item) => item.kind === stage.kind && item.id)
                .map((item) => ({ value: item.id, label: item.name })),
            ]}
          />
        </FieldShell>
      ))}
      <div class="flex flex-wrap items-center gap-2">
        <Button
          disabled={draft.length >= 30}
          onClick={() =>
            setDraft((list) => [
              ...list,
              {
                id: '',
                name: '',
                kind: 'open',
                color: '#64748b',
                is_default_initial: 0,
                is_system_qualifying: 0,
                is_system_booking: 0,
              },
            ])
          }
        >
          Novo estágio
        </Button>
        <Button type="submit" variant="primary" disabled={saving}>
          Salvar estágios
        </Button>
      </div>
      <Status text={error} />
    </form>
  );
}

/** Lista de motivos de perda, um por linha. */
export function LossReasons({
  reasons,
  onSave,
}: {
  reasons: string[];
  onSave: (reasons: string[]) => Promise<void>;
}) {
  const [text, setText] = useState(reasons.join('\n'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      class="flex flex-col gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError('');
        try {
          await onSave(
            text
              .split('\n')
              .map((item) => item.trim())
              .filter(Boolean),
          );
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : 'Falha ao salvar.');
        } finally {
          setSaving(false);
        }
      }}
    >
      <FieldShell id="crm-loss-reasons" label="Um motivo por linha">
        <textarea
          id="crm-loss-reasons"
          rows={6}
          value={text}
          onInput={(event) => setText(event.currentTarget.value)}
          class={cx(controlClass, 'py-2.5')}
        />
      </FieldShell>
      <Button type="submit" variant="primary" class="self-start" disabled={saving}>
        Salvar motivos
      </Button>
      <Status text={error} />
    </form>
  );
}
