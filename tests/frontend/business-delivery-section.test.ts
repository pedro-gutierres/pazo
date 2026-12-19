import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import {
  type BusinessDeliveryProps,
  BusinessDeliverySection,
} from '../../src/client/business/business-delivery-section';
import { typedCents } from '../../src/client/business/business-money';
import { preactDom } from '../helpers/preact-dom';

test('Valor digitado de qualquer jeito vira centavos', () => {
  for (const [typed, cents] of [
    ['R$ 1.200,50', 120050],
    ['1.200', 120000],
    ['12.5', 1250],
    ['6', 600],
    ['', 0],
    ['grátis', 0],
  ] as const)
    assert.equal(typedCents(typed), cents, typed);
});

test('Entrega: bairros só para quem entrega, e Enter não envia o resto da tela', async (t) => {
  const dom = preactDom();
  t.after(() => dom.cleanup());
  const events: unknown[] = [];
  const draft = {
    accepts_delivery: true,
    accepts_pickup: false,
    accepts_pay_on_delivery: true,
    accepts_cash_change: false,
    min_order: '',
  };
  const actions: BusinessDeliveryProps['actions'] = {
    onChange: (patch) => events.push(patch),
    onSave: () => events.push('save'),
    onAddZone: async (zone) => events.push(zone) > 0,
    onRemoveZone: (id) => events.push(['remove', id]),
  };
  const draw = (patch: Partial<typeof draft>) =>
    render(
      h(BusinessDeliverySection, {
        state: {
          draft: { ...draft, ...patch },
          zones: [
            { id: 'z1', name: 'Centro', fee_cents: 600, estimated_minutes: 40, active: true },
          ],
          busy: false,
          error: '',
        } as BusinessDeliveryProps['state'],
        actions,
      }),
      dom.container,
    );
  const byId = (id: string) => dom.document.getElementById(id) as unknown as HTMLInputElement;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  draw({});
  assert.match(dom.container.textContent!, /Centro.*6,00.*40 min/);
  byId('newZoneNameInput').value = ' Vila Nova ';
  byId('newZoneNameInput').dispatchEvent(
    new dom.window.Event('input', { bubbles: true }) as unknown as Event,
  );
  await settle();
  const enter = new dom.window.KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  });
  byId('newZoneNameInput').dispatchEvent(enter as unknown as Event);
  await settle();
  assert.equal(enter.defaultPrevented, true);
  assert.equal(byId('newZoneNameInput').value, '', 'pronto para o próximo bairro');
  dom.container.querySelector<HTMLElement>('[data-zone-id="z1"] button')!.click();
  byId('btnSaveDelivery').click();
  assert.deepEqual(events, [{ name: 'Vila Nova', fee: '', minutes: 40 }, ['remove', 'z1'], 'save']);

  draw({ accepts_delivery: false, accepts_pickup: true });
  assert.equal(byId('newZoneNameInput'), null);
});
