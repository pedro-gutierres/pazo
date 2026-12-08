import assert from 'node:assert/strict';
import test from 'node:test';
import { runAttendanceEngine } from '../../src/attendance/engine';
import { buildAttendanceTools } from '../../src/attendance/tools';
import type { Env } from '../../src/shared/types';

const modules = { agenda: true, crm: false, followup: false, tracking: false, health: false };

const toolNames = (productRequests: boolean, simulation: boolean) =>
  buildAttendanceTools({
    catalog: [],
    rule: null,
    modules,
    allowCatalogActions: false,
    canBookCatalog: false,
    simulation,
    productRequests,
  }).map((tool) => tool.name);

test('Pedido de produto: a ferramenta só existe em produção, no negócio que pode passar a vender', () => {
  assert.ok(toolNames(true, false).includes('anotar_pedido_de_produto'));
  assert.ok(!toolNames(false, false).includes('anotar_pedido_de_produto'));
  assert.ok(!toolNames(true, true).includes('anotar_pedido_de_produto'), 'simulador não anota');
});

test('Pedido de produto: a IA anota em silêncio e segue o atendimento', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  let recorded = 0;
  globalThis.fetch = (async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (calls === 1) {
      assert.ok(
        body.tools.some((tool: { name: string }) => tool.name === 'anotar_pedido_de_produto'),
      );
      return Response.json({
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'p1', name: 'anotar_pedido_de_produto', input: {} }],
      });
    }
    return Response.json({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Por aqui a gente agenda corte e barba. Quer marcar?' }],
    });
  }) as typeof fetch;
  try {
    const result = await runAttendanceEngine({
      env: { ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: 'mock', DB: {} as D1Database } as Env,
      tenantId: 't-barbearia',
      conversationId: 'conv-1',
      mode: 'production',
      channel: 'whatsapp',
      config: { business_name: 'Barbearia' },
      catalog: [],
      rule: null,
      modules,
      allowCatalogActions: false,
      canBookCatalog: false,
      history: [{ role: 'user', content: 'Vocês vendem pomada?' }],
      runtime: {
        proposeMeeting: async () => ({ ok: false, message: '' }),
        bookAppointment: async () => ({ ok: false, message: '' }),
        confirmAppointment: async () => ({ ok: false, message: '' }),
        recordProductRequest: async () => {
          recorded++;
        },
      },
    });
    assert.equal(recorded, 1);
    assert.equal(result?.reply, 'Por aqui a gente agenda corte e barba. Quer marcar?');
  } finally {
    globalThis.fetch = original;
  }
});
