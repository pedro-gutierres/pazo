import type { FunnelDefinition } from '../src/funnel-contract';

export const paidFunnel = { objective_type: 'schedule_paid', steps: { price: 'R$ 100', charge_timing: 'na_hora' } } satisfies FunnelDefinition;
export const freeFunnel = { objective_type: 'schedule_free', steps: { invite_text: 'Sua primeira avaliação é uma cortesia.' } } satisfies FunnelDefinition;
export const handoffFunnel = { objective_type: 'qualify_handoff', steps: { attendance_mode: 'chat', qualification_questions: ['Qual é sua meta?'] } } satisfies FunnelDefinition;
export const salesFunnel = { objective_type: 'sell_link', steps: { conversion_offers: [{ name: 'Kit', url: 'https://example.test/comprar' }] } } satisfies FunnelDefinition;
export const triageFunnel = { objective_type: 'support_triage', steps: { faq_items: [{ question: 'Qual é o prazo?', answer: 'Dois dias.' }] } } satisfies FunnelDefinition;

export function isAttendanceClassification(body: { system?: { text: string }[] } | null) {
  return body?.system?.[0]?.text.startsWith('Classifique a intenção de atendimento') === true;
}

export function attendanceClassification(intent = 'funnel') {
  return Response.json({ content: [{ type: 'text', text: intent }], stop_reason: 'end_turn' });
}

export async function seedFunnel(db: D1Database, tenantId: string, definition: FunnelDefinition, label = definition.objective_type) {
  const id = tenantId + '-' + label;
  await db.prepare(`INSERT INTO funnels(id,tenant_id,name,objective_type,steps_json,behavior_json) VALUES(?1,?2,?3,?4,?5,?6)
    ON CONFLICT(id) DO NOTHING`).bind(id,tenantId,label,definition.objective_type,JSON.stringify(definition.steps),JSON.stringify(definition.behavior ?? {})).run();
  return id;
}
