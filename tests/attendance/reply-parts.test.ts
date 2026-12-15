import assert from 'node:assert/strict';
import test from 'node:test';
import { replyGroups } from '../../src/attendance/reply/reply-parts';

test('Resposta: mensagem separada sai sozinha no fim, mesmo sem dividir parágrafos', () => {
  const text = 'Pronto!\n\nVale 30 minutos.';
  assert.deepEqual(
    replyGroups(text, { split: false, instagram: false, separateMessages: ['000201abc'] }),
    ['Pronto!\n\nVale 30 minutos.', '000201abc'],
  );
  assert.deepEqual(
    replyGroups(text, { split: true, instagram: false, separateMessages: ['000201abc'] }),
    ['Pronto!', 'Vale 30 minutos.', '000201abc'],
  );
});

test('Resposta: link continua colado no último grupo no WhatsApp e sozinho no Instagram', () => {
  const link = 'https://loja.test/p';
  assert.deepEqual(
    replyGroups('Oi\n\nSegue', { split: true, instagram: false, followUpLink: link }),
    ['Oi', `Segue\n\n${link}`],
  );
  assert.deepEqual(
    replyGroups('Oi\n\nSegue', { split: true, instagram: true, followUpLink: link }),
    ['Oi', 'Segue', link],
  );
  assert.deepEqual(replyGroups('a\n\nb\n\nc\n\nd', { split: true, instagram: false }), [
    'a',
    'b',
    'c\n\nd',
  ]);
});
