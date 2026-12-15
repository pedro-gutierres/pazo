import assert from 'node:assert/strict';
import test from 'node:test';
import { runAttendanceEngine } from '../../src/attendance/engine/engine';
import { buildAttendanceTools } from '../../src/attendance/engine/tools';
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

test('Motor: rodadas de ferramenta esgotadas ganham uma última chamada só para escrever', async () => {
  const original = globalThis.fetch;
  const bodies: any[] = [];
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    bodies.push(body);
    if (body.tool_choice?.type === 'none') {
      return Response.json({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Anotei! Quer que eu veja mais alguma coisa?' }],
      });
    }
    return Response.json({
      stop_reason: 'tool_use',
      content: [
        {
          type: 'tool_use',
          id: `p${bodies.length}`,
          name: 'anotar_pedido_de_produto',
          input: {},
        },
      ],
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
        recordProductRequest: async () => {},
      },
    });
    // 4 rodadas com ferramenta e a quinta, sem ferramenta, com o texto.
    assert.equal(bodies.length, 5);
    assert.equal(
      bodies.slice(0, 4).some((body) => body.tool_choice),
      false,
    );
    assert.deepEqual(bodies[4].tool_choice, { type: 'none' });
    assert.equal(result?.reply, 'Anotei! Quer que eu veja mais alguma coisa?');
  } finally {
    globalThis.fetch = original;
  }
});
