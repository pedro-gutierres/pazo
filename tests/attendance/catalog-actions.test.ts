import { confirmSelection } from '../helpers/confirm-selection';
import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeText, claudeToolUse, lastToolResult } from '../helpers/rule-fixtures';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { account, api, catalog, operate, ready, setup } from '../helpers/account-fixtures';
import { inbound, queueJob, setChannelConfig } from '../helpers/reply-fixtures';

test('Catálogo fora da regra consulta itens, respeita a opção e confirma reservas com as próprias condições', async () => {
  const { db, env } = setup();
  const owner = await account(env);
  await ready(db, owner.id, false);
  seedCatalogFixture(db.sqlite, owner.id, [
    { ...catalog[0]!, kind: 'service', page: 'services', modality: 'presencial', pricing: 'free' },
    {
      id: 'limpeza',
      kind: 'service',
      page: 'services',
      modality: 'presencial',
      name: 'Limpeza',
      checked: true,
      pricing: 'paid',
      price: '120',
      currency: 'BRL',
      duration: '40 min',
    },
    {
      id: 'kit',
      kind: 'physical',
      page: 'products',
      pricing: 'paid',
      name: 'Kit de cuidados',
      checked: true,
      price: '50',
      currency: 'BRL',
      note: 'Inclui dois itens.',
      fulfillment: 'Retirada na loja',
      checkout_url: 'https://example.test/kit',
    },
    {
      id: 'desativado',
      kind: 'service',
      page: 'services',
      name: 'Desativado',
      checked: false,
      duration: '30 min',
    },
  ]);
  assert.equal((await operate(env, owner.cookie)).status, 200);
  const selectionPath = '/api/attendance/selection';
  const getSelection = async () =>
    ((await (await api(env, selectionPath, owner.cookie)).json()) as any).selection;
  const patch = async (value: object) => {
    const draft = { ...(await getSelection()), ...value };
    const response = await confirmSelection((impactId) =>
      api(env, selectionPath, owner.cookie, { ...draft, impactId }, 'PUT'),
    );
    if (response.ok) assert.equal((await operate(env, owner.cookie)).status, 200);
    return response;
  };
  assert.equal((await patch({ allow_catalog_actions: 'yes' })).status, 400);
  const allowedWhatsapp = async () => (await getSelection()).allow_catalog_actions;
  assert.equal(await allowedWhatsapp(), false);
  const sent: string[] = [];
  const old = globalThis.fetch;
  let handler!: (body: any, step: number) => Record<string, unknown>;
  let step = 0;
  let changeDuringReply = false;
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(input).includes('anthropic')) {
      step++;
      if (changeDuringReply && step === 1) {
        changeDuringReply = false;
        assert.equal((await patch({ allow_catalog_actions: false })).status, 200);
      }
      return Response.json(handler(body, step));
    }
    sent.push(body.text.body);
    return Response.json({ messages: [{ id: 'flex-' + sent.length }] });
  };
  const send = async (
    text: string,
    nextHandler: (body: any, step: number) => Record<string, unknown>,
  ) => {
    step = 0;
    handler = nextHandler;
    assert.equal((await inbound(env, owner.id, crypto.randomUUID(), text)).acked, true);
    return sent.at(-1)!;
  };
  try {
    // 1. Com allow_catalog_actions=false, pode consultar detalhes mas link de compra fora da regra é bloqueado.
    const infoReply = await send('Quanto custa o kit?', (body, round) => {
      if (round === 1) return claudeToolUse('consultar_catalogo', { query: 'Kit de cuidados' });
      const result = lastToolResult(body);
      assert.equal(result?.items?.[0]?.price, 'R$ 50,00');
      assert.equal(result?.items?.[0]?.can_act, false);
      return claudeText('O Kit de cuidados custa R$ 50,00.');
    });
    assert.match(infoReply, /R\$ 50,00/);
    assert.doesNotMatch(infoReply, /https:/);

    const blockedBuy = await send('Quero comprar o kit.', (body, round) => {
      assert.ok(!body.tools.some((t: any) => t.name === 'obter_link_compra'));
      if (round === 1) return claudeText('A equipe pode ajudar com a compra do kit.');
      return claudeText('A equipe pode ajudar.');
    });
    assert.match(blockedBuy, /A equipe pode ajudar/);

    assert.equal(
      (await setChannelConfig(env, owner.cookie, 'instagram', { allow_catalog_actions: true }))
        .status,
      400,
    );
    const saved = await patch({ allow_catalog_actions: true });
    assert.equal(saved.status, 200);
    assert.equal(await allowedWhatsapp(), true);
    const bought = await send('Quero comprar o kit.', (body, round) => {
      if (round === 1)
        return claudeToolUse('obter_link_compra', { product_name: 'Kit de cuidados' });
      const result = lastToolResult(body);
      assert.equal(result?.ok, true);
      assert.equal(result?.checkout_url, 'https://example.test/kit');
      return claudeText('Aqui está o link do Kit de cuidados: ' + result!.checkout_url);
    });
    assert.match(bought, /https:\/\/example\.test\/kit/);

    // 3. Agendar serviço fora da regra grava no banco com id, nome e duração oficiais, e rejeita conflito.
    const booked = await send(
      'Quero limpeza dia 2 de janeiro de 2036 às 9h. Meu nome é Ana Silva.',
      (body, round) => {
        if (round === 1) {
          return claudeToolUse('agendar_horario', {
            service_name: 'Limpeza',
            scheduled_at: '2036-01-02 09:00',
            customer_name: 'Ana Silva',
          });
        }
        const result = lastToolResult(body);
        assert.equal(result?.ok, true);
        return claudeText(result!.message);
      },
    );
    assert.match(booked, /📅 Limpeza · .* · com Profissional/);
    const appointment = await db
      .prepare('SELECT service_id, service_name, duration FROM appointments')
      .first();
    assert.deepEqual(
      { ...appointment },
      { service_id: 'limpeza', service_name: 'Limpeza', duration: '40 min' },
    );

    const conflict = await send('Quero outra limpeza no mesmo horário.', (body, round) => {
      if (round === 1) {
        return claudeToolUse('agendar_horario', {
          service_name: 'Limpeza',
          scheduled_at: '2036-01-02 09:00',
          customer_name: 'Ana Silva',
        });
      }
      const result = lastToolResult(body);
      assert.equal(result?.ok, false);
      return claudeText(result!.message);
    });
    assert.match(conflict, /indisponível/);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM appointments').first('n'), 1);

    // 4. Desativar allow_catalog_actions cancela a resposta em andamento.
    changeDuringReply = true;
    step = 0;
    handler = (body, round) => {
      if (body.tools.some((t: any) => t.name === 'obter_link_compra') && round === 1) {
        return claudeToolUse('obter_link_compra', { product_name: 'Kit de cuidados' });
      }
      return claudeText('A equipe pode ajudar você a concluir esse pedido por aqui.');
    };
    const job = {
      phoneNumberId: 'phone-' + owner.id,
      from: '5511999999999',
      channel: 'whatsapp' as const,
      waMessageId: 'flex-revoked',
      type: 'text',
      text: 'Quero comprar o kit de novo.',
    };
    const before = sent.length;
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal(sent.length, before);
    assert.equal(await allowedWhatsapp(), false);

    // 5. Item desativado não aparece na consulta; encaminhamento de suporte pausa sem disparar QualifiedLead.
    const missingItem = await send('Vocês fazem Desativado?', (body, round) => {
      if (round === 1) return claudeToolUse('consultar_catalogo', { query: 'Desativado' });
      if (round === 2) {
        assert.equal(lastToolResult(body)?.found, 0);
        return claudeToolUse('transferir_para_equipe', {
          reason: 'Faltam informações no catálogo.',
          support: true,
        });
      }
      return claudeText('Vou encaminhar sua dúvida para a equipe.');
    });
    assert.match(missingItem, /Vou encaminhar/);
    assert.match(
      String(
        await db
          .prepare('SELECT handoff_reason FROM conversations WHERE tenant_id=?1')
          .bind(owner.id)
          .first('handoff_reason'),
      ),
      /Faltam informações/,
    );
    assert.equal(
      await db
        .prepare('SELECT ai_paused FROM conversations WHERE tenant_id=?1')
        .bind(owner.id)
        .first('ai_paused'),
      1,
    );
    assert.equal(
      await db
        .prepare("SELECT COUNT(*) AS n FROM tracking_events WHERE webhook_event='ai.handoff'")
        .first('n'),
      0,
    );
  } finally {
    globalThis.fetch = old;
  }
});
