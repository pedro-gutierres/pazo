import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { buildCatalogDetailStatements } from '../../src/app/attendance/catalog-details';
import {
  catalogPriceCents,
  formatCatalogPrice,
  formatCentsAsDecimal,
  parseCatalogPriceToCents,
  saveCatalogItem,
} from '../../src/catalog';
import { MockD1Database } from '../helpers/d1-mock';

test('Catálogo em centavos: conversão, formatação e separação comum + detalhes por vertical', async () => {
  assert.equal(parseCatalogPriceToCents('150'), 15000);
  assert.equal(parseCatalogPriceToCents('19,90'), 1990);
  assert.equal(parseCatalogPriceToCents('19.5'), 1950);
  assert.equal(parseCatalogPriceToCents('abc'), null);
  assert.equal(formatCentsAsDecimal(15000), '150');
  assert.equal(formatCentsAsDecimal(1990), '19.90');
  assert.equal(formatCatalogPrice({ price_cents: 1990, currency: 'BRL' }), 'R$ 19,90');
  assert.equal(catalogPriceCents({ price_cents: 1990, currency: 'BRL' }), 1990);
  assert.equal(catalogPriceCents({ price_cents: 1990, currency: 'USD' }), null);

  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const d1 = db as unknown as D1Database;
  db.sqlite
    .prepare(`INSERT INTO tenants(id, name, preset_id) VALUES ('t1', 'Estúdio', 'agenda_services')`)
    .run();

  const tenant = (await getTenantById(d1, 't1'))!;
  const savedService = await saveCatalogItem({
    db: d1,
    tenant,
    input: {
      kind: 'service',
      page: 'services',
      name: 'Corte',
      duration: '45',
      modality: 'presencial',
      pricing: 'paid',
      price_cents: 8500,
      currency: 'BRL',
      price_type: 'from',
      revision: await saveCatalogItemRevision(d1, tenant),
    },
    buildDetailStatements: (item, rev) => buildCatalogDetailStatements(d1, 't1', item, rev),
  });

  assert.equal(savedService.created, true);
  assert.equal(savedService.item.price_cents, 8500);
  assert.equal(savedService.item.price, '85');
  assert.equal(savedService.item.price_type, 'from');

  const commonRow = db.sqlite
    .prepare(
      'SELECT price_cents, price_type, vertical FROM catalog_items WHERE tenant_id=? AND id=?',
    )
    .get('t1', savedService.item.id) as {
    price_cents: number;
    price_type: string;
    vertical: string;
  };
  assert.deepEqual({ ...commonRow }, { price_cents: 8500, price_type: 'from', vertical: 'agenda' });

  const detailRow = db.sqlite
    .prepare(
      'SELECT duration, modality FROM agenda_service_details WHERE tenant_id=? AND item_id=?',
    )
    .get('t1', savedService.item.id) as { duration: string; modality: string };
  assert.deepEqual({ ...detailRow }, { duration: '45 min', modality: 'presencial' });
});

async function saveCatalogItemRevision(
  db: D1Database,
  tenant: NonNullable<Awaited<ReturnType<typeof getTenantById>>>,
) {
  const { listCatalog } = await import('../../src/catalog');
  return (await listCatalog(db, tenant)).revision;
}
