import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalogSection } from '../../src/attendance/prompt/prompt-catalog';
import {
  catalogBookingService,
  catalogPending,
  catalogPendingCodes,
  formatOfferPrice,
} from '../../src/catalog';
import type { CatalogItem } from '../../src/shared/types';

const cleaning: CatalogItem = {
  id: 'limpeza',
  vertical: 'agenda',
  kind: 'service',
  name: 'Limpeza',
  duration: '40 min',
  modality: 'presencial',
  price_type: 'quote',
};

test('Serviço sem preço fica a combinar: completo, agendável e sem valor inventado', () => {
  assert.deepEqual(catalogPending(cleaning), []);
  assert.deepEqual(catalogPendingCodes(cleaning), []);
  assert.equal(catalogBookingService([cleaning], 'limpeza')?.id, 'limpeza');
  assert.equal(formatOfferPrice(cleaning), 'A combinar');
  const prompt = buildCatalogSection([cleaning], undefined, true, false).join('\n');
  assert.match(prompt, /Limpeza \(Agendável, duração: 40 min\) \[Preço: A combinar/);
  assert.match(prompt, /não informe nem estime valor/i);
});

test('Serviço pago sem valor e produto sem condição continuam incompletos', () => {
  const paid: CatalogItem = { ...cleaning, pricing: 'paid', price_type: 'fixed' };
  assert.deepEqual(catalogPendingCodes(paid), ['price']);
  assert.equal(catalogBookingService([paid], 'limpeza'), undefined);
  assert.ok(
    catalogPendingCodes({ id: 'p', vertical: 'store', kind: 'physical', name: 'Creme' }).includes(
      'pricing',
    ),
  );
  assert.equal(formatOfferPrice({ vertical: 'quotes', price_type: 'quote' }), 'Sob orçamento');
});
