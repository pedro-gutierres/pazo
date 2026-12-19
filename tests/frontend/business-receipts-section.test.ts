import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  BusinessReceiptsSection,
  type BusinessReceiptsProps,
} from '../../src/client/business/business-receipts-section';
import type { WorkspaceIntegration } from '../../src/integrations/integrations-contract';
import { preactDom } from '../helpers/preact-dom';

function props(patch: Partial<BusinessReceiptsProps> = {}) {
  const calls: string[] = [];
  const base: BusinessReceiptsProps = {
    pix: {
      draft: { pix_key: 'a@b.test', pix_recipient_name: 'Ana' },
      saving: false,
      error: '',
    },
    integrations: { loaded: true, integrations: [], notice: '', busy: null },
    actions: {
      onPix: (change) => calls.push(`pix:${JSON.stringify(change)}`),
      onSavePix: () => calls.push('save'),
      integration: {
        onConnect: (provider) => calls.push(`connect:${provider}`),
        onDisconnect: (provider) => calls.push(`disconnect:${provider}`),
        onSettings: (settings) => calls.push(`settings:${settings.max_installments}`),
      },
    },
    ...patch,
  };
  return { calls, base };
}

const mercadoPago = (status: WorkspaceIntegration['status']): WorkspaceIntegration => ({
  provider: 'mercadopago',
  status,
  account: status === 'disconnected' ? null : 'PIZZARIA',
  settings: status === 'connected' ? { max_installments: 3 } : null,
});

test('Recebimentos salva a chave Pix pelo botão ou Enter, sem enviar o resto da tela', () => {
  const dom = preactDom();
  try {
    const { calls, base } = props();
    render(h(BusinessReceiptsSection, base), dom.container);
    const key = dom.document.getElementById('receiptsPixKey') as unknown as HTMLInputElement;
    assert.equal(key.value, 'a@b.test');
    key.value = 'novo@b.test';
    key.dispatchEvent(new dom.window.Event('input', { bubbles: true }) as unknown as Event);
    const enter = new dom.window.KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    key.dispatchEvent(enter as unknown as Event);
    assert.equal(enter.defaultPrevented, true);
    dom.document.getElementById('btnSavePix')!.click();
    assert.deepEqual(calls, ['pix:{"pix_key":"novo@b.test"}', 'save', 'save']);
  } finally {
    dom.cleanup();
  }
});

test('Só quem faz orçamento escolhe o sinal, junto da chave Pix', () => {
  const dom = preactDom();
  try {
    const { calls, base } = props();
    render(h(BusinessReceiptsSection, base), dom.container);
    assert.equal(dom.document.getElementById('receiptsDeposit'), null);
    const draft = { ...base.pix!.draft!, deposit_percent: 0 };
    render(h(BusinessReceiptsSection, { ...base, pix: { ...base.pix!, draft } }), dom.container);
    assert.match(dom.container.textContent!, /Sem sinal/);
    const deposit = dom.document.getElementById('receiptsDeposit') as unknown as HTMLInputElement;
    deposit.value = '130';
    deposit.dispatchEvent(new dom.window.Event('input', { bubbles: true }) as unknown as Event);
    assert.deepEqual(calls, ['pix:{"deposit_percent":100}']);
  } finally {
    dom.cleanup();
  }
});

test('Recebimentos liga o Mercado Pago e mostra as parcelas quando conectado', () => {
  const dom = preactDom();
  try {
    const { calls, base } = props();
    const draw = (item: WorkspaceIntegration, notice = '') =>
      render(
        h(BusinessReceiptsSection, {
          ...base,
          pix: null,
          integrations: {
            ...base.integrations,
            integrations: [item],
            notice,
            noticeProvider: 'mercadopago',
          },
        }),
        dom.container,
      );
    draw(mercadoPago('disconnected'));
    assert.equal(dom.document.getElementById('receiptsPixKey'), null);
    const connect = [...dom.container.querySelectorAll('button')].find((button) =>
      /Conectar Mercado Pago/.test(button.textContent!),
    )!;
    connect.click();
    assert.deepEqual(calls, ['connect:mercadopago']);
    assert.equal(dom.container.querySelector('[name="max_installments"]'), null);

    draw(mercadoPago('connected'), 'Mercado Pago conectado.');
    assert.match(dom.document.getElementById('receiptsNotice')!.textContent!, /conectado/);
    assert.match(dom.container.textContent!, /Conta PIZZARIA/);
    const installments = dom.container.querySelector<HTMLSelectElement>(
      '[name="max_installments"]',
    )!;
    assert.equal(installments.value, '3');
    installments.value = '6';
    installments.dispatchEvent(
      new dom.window.Event('change', { bubbles: true }) as unknown as Event,
    );
    assert.equal(calls.at(-1), 'settings:6');
  } finally {
    dom.cleanup();
  }
});

test('Sem Pix e sem Mercado Pago disponível, o bloco não aparece', () => {
  const dom = preactDom();
  try {
    render(h(BusinessReceiptsSection, props({ pix: null }).base), dom.container);
    assert.equal(dom.container.textContent, '');
  } finally {
    dom.cleanup();
  }
});
