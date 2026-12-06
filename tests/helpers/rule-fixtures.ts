import { attendanceFormKind, type RuleDefinition } from '../../src/rules/contract';

export const serviceRule = {
  steps: { service_ids: ['avaliacao'] },
} satisfies RuleDefinition;
export const handoffRule = {
  steps: { attendance_mode: 'chat', qualification_questions: ['Qual é sua meta?'] },
} satisfies RuleDefinition;
export const salesRule = {
  steps: { products: [{ id: 'kit' }] },
} satisfies RuleDefinition;
export const triageRule = {
  steps: { faq_items: [{ question: 'Qual é o prazo?', answer: 'Dois dias.' }] },
} satisfies RuleDefinition;

export function claudeText(text: string) {
  return { content: [{ type: 'text', text }], stop_reason: 'end_turn' };
}

export function claudeToolUse(
  name: string,
  input: Record<string, unknown>,
  options?: { id?: string; text?: string; stopReason?: string },
) {
  return {
    stop_reason: options?.stopReason ?? 'tool_use',
    content: [
      ...(options?.text ? [{ type: 'text', text: options.text }] : []),
      { type: 'tool_use', id: options?.id ?? 'tool_1', name, input },
    ],
  };
}

export function lastToolResult(body: { messages?: any[] } | null): Record<string, any> | null {
  const last = body?.messages?.at(-1);
  if (!Array.isArray(last?.content)) return null;
  const results = last.content.filter((item: any) => item?.type === 'tool_result');
  const block =
    results.findLast((item: any) => !item.tool_use_id.startsWith('qualification_')) ??
    results.at(-1);
  if (!block?.content) return null;
  try {
    return JSON.parse(block.content);
  } catch {
    return { raw: block.content };
  }
}

export async function seedRule(
  db: D1Database,
  tenantId: string,
  definition: RuleDefinition,
  label: string = {
    booking: 'schedule_service',
    qualification: 'qualify_handoff',
    sales: 'sell_link',
    support: 'support_triage',
  }[attendanceFormKind(definition.steps)],
) {
  const id = tenantId + '-' + label;
  await db
    .prepare(`INSERT INTO rules(id,tenant_id,name,steps_json,behavior_json) VALUES(?1,?2,?3,?4,?5)
    ON CONFLICT(id) DO NOTHING`)
    .bind(
      id,
      tenantId,
      label,
      JSON.stringify(definition.steps),
      JSON.stringify(definition.behavior ?? {}),
    )
    .run();
  return id;
}

export function withQualificationEvidence(
  body: { messages: { role: string; content: unknown }[] },
  response: ReturnType<typeof claudeToolUse>,
  excerpts: string[],
) {
  const current = body.messages
    .filter(({ role, content }) => role === 'user' && typeof content === 'string')
    .at(-1);
  const match = /\[Mensagem (\d+)\]/.exec(String(current?.content));
  if (!match) throw new Error('A mensagem atual não tem ID para qualificação');
  return {
    ...response,
    content: [
      ...response.content,
      ...excerpts.map((excerpt, index) => ({
        type: 'tool_use',
        id: 'qualification_' + index,
        name: 'registrar_evidencia_qualificacao',
        input: { question_id: index + 1, message_id: Number(match[1]), excerpt },
      })),
    ],
  };
}
