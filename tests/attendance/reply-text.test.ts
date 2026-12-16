import assert from 'node:assert/strict';
import test from 'node:test';
import { chatFormatting } from '../../src/attendance/engine/text';
import { splitReplyText } from '../../src/attendance/reply/reply-parts';
import { claudeText } from '../helpers/rule-fixtures';
import { immediate, setup } from '../helpers/account-fixtures';
import {
  baseCatalog,
  createRule,
  createWorkspace,
  mockExternal,
  runInbound,
  runSimulation,
  setChannelFunnel,
  switchAttendanceType,
} from '../helpers/attendance-fixtures';

test('Partes respeitam o limite por canal e conservam parâmetros de URLs', () => {
  const url = 'https://example.test/checkout?ref=abc%2Fdef&key=123';
  for (const instagram of [false, true]) {
    const maximum = instagram ? 1000 : 4000;
    const size = (part: string) => (instagram ? Buffer.byteLength(part) : part.length);
    const emoji = '🙂';
    const prefix = emoji.repeat(Math.floor((maximum - 10) / size(emoji)));
    const parts = splitReplyText(`${prefix} ${url} Obrigado.`, instagram);
    assert.ok(parts.length > 1);
    assert.ok(parts.every((part) => size(part) <= maximum));
    assert.ok(parts.some((part) => part.includes(url)));
    assert.equal(parts.join(' ').match(/https:\/\//g)?.length, 1);
  }
  const oversized = `https://example.test/checkout?ref=${'a'.repeat(1000)}`;
  const instagram = splitReplyText(`Pague por aqui: ${oversized}`, true);
  assert.match(instagram.join(' '), /Peça outro link/);
  assert.doesNotMatch(instagram.join(' '), /https:\/\//);
  assert.ok(splitReplyText(oversized, false)[0].includes(oversized));

  const prefix = 'https://example.test/';
  const exactFit = prefix + 'a'.repeat(1000 - prefix.length - 2) + '\u0600';
  assert.deepEqual(splitReplyText(exactFit + '<fim>', true), [exactFit, '<fim>']);
});

test('Checkout autorizado depois de cinco mil caracteres ainda é enviado inteiro em texto', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  switchAttendanceType(db, ws.id, 'store');
  const rule = await createRule(env, ws.cookie, 'Venda do kit', {
    steps: { products: [{ id: 'kit' }] },
    behavior: { ...immediate, voice_replies: true },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const link = 'https://example.test/kit';
  const network = mockExternal(() => claudeText('Informações sobre o kit. '.repeat(201) + link));
  try {
    await runInbound(env, ws.id, 'Quero comprar o kit.');
    assert.ok(network.whatsappMessages.length > 1);
    assert.ok(network.whatsappMessages.every((part) => part.length <= 4000));
    assert.match(network.whatsappMessages.at(-1)!, /https:\/\/example\.test\/kit$/);
  } finally {
    network.restore();
  }
});

test('Saudação simples ("Oi, tudo bem?") passa direto pelo motor no tom da regra sem trava robótica', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  const funnel = await createRule(env, ws.cookie, 'Agendamento Sofisticado', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { tone: 'sofisticado', response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: funnel.id });

  const prodMock = mockExternal((body) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Tom: sofisticado e caloroso/);
    assert.match(prompt, /simples "oi" ou "bom dia"/);
    return claudeText(
      'Olá! Que prazer falar com você. Como posso auxiliar no seu agendamento na Atelier Aurora?',
    );
  });
  try {
    await runInbound(env, ws.id, 'Oi, tudo bem?');
    assert.equal(prodMock.aiCalls.length, 1, 'Não deve existir chamada prévia de classificador');
    assert.equal(prodMock.whatsappMessages.length, 1);
    assert.match(prodMock.whatsappMessages[0], /Atelier Aurora/);
    assert.doesNotMatch(prodMock.whatsappMessages[0], /pedido ou.*contratar|já está em andamento/i);
  } finally {
    prodMock.restore();
  }

  const simMock = mockExternal((body) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Tom: sofisticado e caloroso/);
    return claudeText('Olá! Que prazer falar com você. Em que posso ajudar hoje?');
  });
  try {
    const sim = await runSimulation(env, ws.cookie, funnel.id, 'Oi, tudo bem?');
    assert.equal(simMock.aiCalls.length, 1);
    assert.match(sim.reply, /prazer falar com você/);
    assert.doesNotMatch(sim.reply, /pedido ou.*contratar|já está em andamento/i);
  } finally {
    simMock.restore();
  }
});

test('Markdown vira formatação de chat: negrito simples no WhatsApp e texto puro no Instagram', () => {
  const text = '## Indicação\nO **Catuaí** e o __Geisha__ estão disponíveis.';
  assert.equal(
    chatFormatting(text, 'whatsapp'),
    'Indicação\nO *Catuaí* e o *Geisha* estão disponíveis.',
  );
  assert.equal(
    chatFormatting(text, 'instagram'),
    'Indicação\nO Catuaí e o Geisha estão disponíveis.',
  );
  assert.equal(chatFormatting('2 ** 3 e _x_', 'whatsapp'), '2 ** 3 e _x_');
});
