import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalogSection } from '../../src/attendance/prompt/prompt-catalog';
import { serviceAdvancePayment, serviceDepositCents } from '../../src/catalog';
import type { CatalogItem } from '../../src/shared/types';

test('Sinal por serviço (Corte sem sinal, Escova R$ 30), grátis/aberto sem percentual, pedido de esclarecimento e recálculo', async () => {
  const corte: CatalogItem = {
    id: 'corte',
    kind: 'service',
    name: 'Corte',
    duration: '60 min',
    pricing: 'paid',
    price_type: 'fixed',
    price: '80.00',
    price_cents: 8000,
    currency: 'BRL',
    modality: 'presencial',
    deposit_percent: 0,
  };
  const escova: CatalogItem = {
    id: 'escova',
    kind: 'service',
    name: 'Escova',
    duration: '45 min',
    pricing: 'paid',
    price_type: 'fixed',
    price: '100.00',
    price_cents: 10000,
    currency: 'BRL',
    modality: 'presencial',
    deposit_percent: 30,
    payment_methods: ['Pix'],
  };
  const avaliacaoGratis: CatalogItem = {
    id: 'gratis',
    kind: 'service',
    name: 'Avaliação gratuita',
    duration: '30 min',
    pricing: 'free',
    price_type: 'fixed',
    deposit_percent: 30,
  };
  const precoAberto: CatalogItem = {
    id: 'aberto',
    kind: 'service',
    name: 'Coloração sob avaliação',
    duration: '90 min',
    pricing: 'paid',
    price_type: 'quote',
    price: '200.00',
    price_cents: 20000,
    deposit_percent: 30,
  };

  assert.equal(serviceDepositCents(corte), null);
  assert.equal(serviceAdvancePayment(corte), undefined);

  assert.equal(serviceDepositCents(escova), 3000);
  assert.match(serviceAdvancePayment(escova) ?? '', /30%.*R\$ 30,00/);

  // Grátis e preço aberto nunca calculam nem exibem sinal percentual
  assert.equal(serviceDepositCents(avaliacaoGratis), null);
  assert.equal(serviceAdvancePayment(avaliacaoGratis), undefined);
  assert.equal(serviceDepositCents(precoAberto), null);
  assert.equal(serviceAdvancePayment(precoAberto), undefined);

  // Prompt com serviços mistos inclui regra de pedir esclarecimento quando cliente não especifica serviço
  const prompt = buildCatalogSection([corte, escova], undefined, true, false).join('\n');
  assert.match(prompt, /Escova[^\n]*R\$ 30,00/);
  assert.doesNotMatch(prompt, /Corte[^\n]*Sinal/);
  assert.match(prompt, /pergunte primeiro qual serviço/i);

  // Mudança de preço recalcula imediatamente o valor do sinal
  const escovaReajustada: CatalogItem = { ...escova, price: '120.00', price_cents: 12000 };
  assert.equal(serviceDepositCents(escovaReajustada), 3600);
  assert.match(serviceAdvancePayment(escovaReajustada) ?? '', /R\$ 36,00/);
  assert.doesNotMatch(serviceAdvancePayment(escovaReajustada) ?? '', /R\$ 30,00/);
});
