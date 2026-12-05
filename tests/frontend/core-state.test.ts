import test from 'node:test';
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';

// Janela vazia: o estado não pode publicar nada nela ao carregar.
(globalThis as any).window ??= {};
const state = await import('../../src/client/core/state');
const { activeChannel, channelRevision, setActiveChannel } = state;

test('Troca de canal avança a revisão uma vez e avisa quem observa uma vez só', () => {
  assert.equal(activeChannel.value, 'whatsapp');
  const start = channelRevision.value;
  const seen: string[] = [];
  const stop = effect(() => {
    seen.push(`${activeChannel.value}:${channelRevision.value - start}`);
  });
  try {
    setActiveChannel('whatsapp');
    assert.equal(channelRevision.value, start);
    setActiveChannel('instagram');
    assert.equal(activeChannel.value, 'instagram');
    assert.equal(channelRevision.value, start + 1);
    setActiveChannel('instagram');
    assert.deepEqual(seen, ['whatsapp:0', 'instagram:1']);
  } finally {
    stop();
  }
});

test('O estado do painel vive só nos sinais, sem ponte em window', () => {
  const published = Object.keys((globalThis as any).window);
  assert.deepEqual(published, []);
  assert.equal((globalThis as any).window.pazoState, undefined);
});
