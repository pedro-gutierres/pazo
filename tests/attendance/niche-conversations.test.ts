import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkspaceModules, tenantConfig } from '../../src/account';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { runAttendanceEngine } from '../../src/attendance/engine/engine';
import { tenantNichePack } from '../../src/attendance/prompt';
import { listCatalogItems } from '../../src/catalog/catalog-repo';
import { presetVerticals } from '../../src/shared/business-presets';
import { READY_NICHE_IDS, getReadyNichePack } from '../../src/shared/niche-packs';
import type { Env } from '../../src/shared/types';
import { tenantAccessFixture } from '../helpers/tenant-access';

// Conversas de teste de cada ramo pronto: o negócio nasce pelo ramo, o motor roda com a IA falsa
// e o pedido que chega à IA carrega o jeito do ramo, a Agenda e os casos graves.

const ANSWERS: Record<string, Record<string, unknown>> = {
  dentist: { insurance: true, insurance_names: 'Amil', urgency: true },
  salon: { sells_products: true },
  aesthetics: {},
  neighborhood_store: { checkout_mode: 'conversation' },
};

type Fixture = Awaited<ReturnType<typeof tenantAccessFixture>>;

/** Cria o negócio do ramo pela mesma rota da tela de criação e devolve o id. */
async function createNicheBusiness(fixture: Fixture, niche: string) {
  fixture.db.sqlite.prepare('UPDATE tenants SET active=0').run();
  const res = await fixture.owner.call('POST', '/api/workspaces', {
    niche,
    name: `Negócio ${niche}`,
    answers: ANSWERS[niche] ?? {},
    requestId: crypto.randomUUID(),
  });
  assert.equal(res.status, 201, await res.clone().text());
  return ((await res.json()) as { workspace: { id: string } }).workspace.id;
}

for (const niche of READY_NICHE_IDS) {
  const pack = getReadyNichePack(niche);
  test(`conversas de teste do ramo ${niche}`, async (t) => {
    const fixture = await tenantAccessFixture(t);
    const id = await createNicheBusiness(fixture, niche);
    const tenant = (await getTenantById(fixture.env.DB, id))!;
    const config = tenantConfig(tenant);
    const catalog = await listCatalogItems(fixture.env.DB, id);
    const modules = parseWorkspaceModules(tenant);
    const expectAgenda = presetVerticals(tenant.preset_id).includes('agenda');
    assert.equal(modules.agenda, expectAgenda);
    assert.ok(pack.testConversations.length > 0);

    for (const conversation of pack.testConversations) {
      const requests: Array<{ system: unknown; tools: { name: string }[] }> = [];
      const original = globalThis.fetch;
      globalThis.fetch = (async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        requests.push(body);
        if (conversation.grave && requests.length === 1)
          return Response.json({
            stop_reason: 'tool_use',
            content: [
              {
                type: 'tool_use',
                id: 'g1',
                name: 'transferir_para_equipe',
                input: { reason: conversation.message, grave: true },
              },
            ],
          });
        return Response.json({
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'Oi! Posso te ajudar com isso.' }],
        });
      }) as typeof fetch;
      let result: Awaited<ReturnType<typeof runAttendanceEngine>> | undefined;
      try {
        result = await runAttendanceEngine({
          env: { ...fixture.env, ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: 'mock' } as Env,
          tenantId: id,
          mode: 'simulation',
          channel: 'whatsapp',
          config,
          catalog,
          rule: null,
          modules,
          allowCatalogActions: true,
          canBookCatalog: true,
          nichePack: tenantNichePack(tenant),
          history: [{ role: 'user', content: conversation.message }],
          runtime: {
            proposeMeeting: async () => ({ ok: false, message: '' }),
            bookAppointment: async () => ({ ok: false, message: '' }),
            confirmAppointment: async () => ({ ok: false, message: '' }),
          },
        });
      } finally {
        globalThis.fetch = original;
      }
      const first = requests[0]!;
      const system =
        typeof first.system === 'string'
          ? first.system
          : (first.system as { text: string }[]).map((block) => block.text).join('\n');
      assert.match(system, /JEITO DESTE NEGÓCIO/, `${niche}: seção do ramo`);
      for (const instruction of pack.aiInstructions)
        assert.ok(system.includes(instruction), `${niche}: ${instruction}`);
      const tools = first.tools.map((tool) => tool.name);
      if (expectAgenda) {
        for (const name of ['consultar_horarios', 'agendar_horario'])
          assert.ok(tools.includes(name), `${niche}: ${name} disponível`);
      }
      if (conversation.grave) {
        const graveLine = system.split('\n').find((line) => line.includes('grave=true')) ?? '';
        for (const graveCase of pack.graveCases)
          assert.ok(graveLine.includes(graveCase), `${niche}: caso grave "${graveCase}"`);
        assert.equal(result?.handoff, conversation.message);
      } else {
        assert.equal(result?.handoff, undefined);
      }
    }
  });
}
