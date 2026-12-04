import { ruleTextLimits as limits, playbookLimits } from '../../rules/contract';
import { Button, controlClass, cx, FieldShell, HelpButton, SelectControl } from '../components';

export type PlaybookKey = 'qualification_questions' | 'objections' | 'faq_items';
export type PlaybookTarget = { id: string; name: string };
export type PlaybookRow = {
  uid: number;
  values: Record<string, string>;
  targetId: string;
  /** Algum campo do item já tem texto: todos passam a ser obrigatórios. */
  filled: boolean;
};
export type PlaybookSpec = {
  key: PlaybookKey;
  title: string;
  action: string;
  required: boolean;
};
export type PlaybookGroupActions = {
  onAdd: () => void;
  onRemove: (uid: number) => void;
  onRowInput: (uid: number) => void;
};

export const playbookFields: Record<PlaybookKey, { key: string; title: string; limit: number }[]> = {
  qualification_questions: [{ key: 'question', title: 'Pergunta de qualificação', limit: limits.short }],
  objections: [
    { key: 'trigger', title: 'Objeção do contato', limit: limits.short },
    { key: 'response', title: 'Resposta sugerida', limit: limits.answer },
  ],
  faq_items: [
    { key: 'question', title: 'Pergunta frequente', limit: limits.short },
    { key: 'answer', title: 'Resposta', limit: limits.answer },
  ],
};

/** Explicação de cada lista: fica só no botão de ajuda, ao lado do título. */
const playbookHelp: Record<PlaybookKey, string> = {
  qualification_questions:
    'Perguntas que a IA faz para saber se o contato tem o perfil. A IA usa as respostas para decidir se o contato está pronto para seguir com o atendimento.',
  objections:
    'O que costuma fazer o cliente hesitar (ex.: "tá caro", "vou pensar") e como você quer que seja conduzido.\n\nA IA usa a sua orientação como abordagem principal para responder o contato. Caso não surta efeito, ela pode ajustar a estratégia para tentar avançar na conversa.',
  faq_items:
    'Perguntas que seus clientes sempre fazem sobre os serviços ou produtos desta regra, com a resposta que você daria.\n\nA IA usa essas respostas como base quando o cliente perguntar, adaptando a forma de falar ao contexto da conversa (sem precisar repetir palavra por palavra).',
};

export function targetsApply(key: PlaybookKey, targets: PlaybookTarget[]) {
  return key !== 'qualification_questions' && targets.length >= 2;
}

/** Lista editável de perguntas, objeções ou dúvidas de uma regra. */
export function PlaybookGroup({
  spec,
  rows,
  targets,
  actions,
}: {
  spec: PlaybookSpec;
  rows: PlaybookRow[];
  targets: PlaybookTarget[];
  actions: PlaybookGroupActions;
}) {
  const limit = playbookLimits[spec.key];
  const withTargets = targetsApply(spec.key, targets);
  return (
    <section
      data-playbook-group={spec.key}
      data-required={String(spec.required)}
      class="flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-5"
    >
      <h3 class="m-0 flex items-center gap-1.5 text-base font-semibold text-pz-ink">
        <span>{spec.title}</span>
        <HelpButton
          title={spec.title}
          text={`${playbookHelp[spec.key]}\n\n${spec.required ? 'De 1 a' : 'Até'} ${limit} itens.`}
        />
      </h3>
      <div data-playbook-list class="flex flex-col gap-3 empty:hidden">
        {rows.map((row, index) => (
          <div
            key={row.uid}
            data-playbook-row={row.uid}
            class="pazo-rule-playbook-row flex flex-col gap-3 rounded-lg bg-pz-soft p-4"
            onInput={() => actions.onRowInput(row.uid)}
          >
            {withTargets && (
              <FieldShell id={`playbook-${row.uid}-target`} label="Sobre qual serviço ou produto?">
                <SelectControl
                  id={`playbook-${row.uid}-target`}
                  labelledBy={`playbook-${row.uid}-target-label`}
                  data-playbook-field="target_id"
                  data-optional="true"
                  value={targets.some((target) => target.id === row.targetId) ? row.targetId : ''}
                  options={[
                    { value: '', label: 'Geral / Todos' },
                    ...targets.map((target) => ({ value: target.id, label: target.name })),
                  ]}
                />
              </FieldShell>
            )}
            {playbookFields[spec.key].map((field) => {
              const id = `playbook-${row.uid}-${field.key}`;
              return (
                <FieldShell key={field.key} id={id} label={field.title}>
                  <textarea
                    id={id}
                    data-playbook-field={field.key}
                    data-optional="false"
                    rows={field.limit > limits.short ? 2 : 1}
                    maxLength={field.limit}
                    required={spec.required || row.filled}
                    defaultValue={row.values[field.key] ?? ''}
                    class={cx(controlClass, 'py-2.5 leading-relaxed')}
                  />
                </FieldShell>
              );
            })}
            <div>
              <Button
                variant="ghost"
                data-playbook-remove=""
                aria-label={`Remover item ${index + 1} de ${spec.title.toLocaleLowerCase('pt-BR')}`}
                onClick={() => actions.onRemove(row.uid)}
              >
                Remover item
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div>
        <Button data-playbook-add="" disabled={rows.length >= limit} onClick={actions.onAdd}>
          {spec.action}
        </Button>
      </div>
    </section>
  );
}
