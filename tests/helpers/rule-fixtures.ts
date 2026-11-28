import type { RuleDefinition } from '../../src/rules/contract';

export const serviceRule = {
  objective_type: 'schedule_service',
  steps: { service_ids: ['avaliacao'] },
} satisfies RuleDefinition;
export const handoffRule = {
  objective_type: 'qualify_handoff',
  steps: { attendance_mode: 'chat', qualification_questions: ['Qual é sua meta?'] },
} satisfies RuleDefinition;
export const salesRule = {
  objective_type: 'sell_link',
  steps: { products: [{ id: 'kit' }] },
} satisfies RuleDefinition;
export const triageRule = {
  objective_type: 'support_triage',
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
  const block = last.content.find((item: any) => item?.type === 'tool_result');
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
  label = definition.objective_type,
) {
  const id = tenantId + '-' + label;
  await db
    .prepare(`INSERT INTO rules(id,tenant_id,name,objective_type,steps_json,behavior_json) VALUES(?1,?2,?3,?4,?5,?6)
    ON CONFLICT(id) DO NOTHING`)
    .bind(
      id,
      tenantId,
      label,
      definition.objective_type,
      JSON.stringify(definition.steps),
      JSON.stringify(definition.behavior ?? {}),
    )
    .run();
  return id;
}
