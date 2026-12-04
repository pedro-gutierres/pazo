import test from 'node:test';
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';

// core/state.ts publica a ponte window.pazoState ao carregar.
(globalThis as any).window ??= {};
const { activeChannel, channelRevision, setActiveChannel } = await import(
  '../../src/client/core/state'
);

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

test('Ponte window.pazoState lê os sinais e troca o canal pela mesma regra', () => {
  const bridge = (globalThis as any).window.pazoState;
  setActiveChannel('instagram');
  const before = channelRevision.value;
  bridge.activeChannel = 'whatsapp';
  assert.equal(activeChannel.value, 'whatsapp');
  assert.equal(bridge.activeChannel, 'whatsapp');
  assert.equal(channelRevision.value, before + 1);
  assert.equal(bridge.channelRevision, before + 1);
  bridge.activeChannel = 'whatsapp';
  assert.equal(channelRevision.value, before + 1);
});
