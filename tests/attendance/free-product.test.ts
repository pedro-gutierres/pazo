import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalogSection } from '../../src/attendance/prompt/prompt-catalog';
import { buildObjectiveSection } from '../../src/attendance/prompt/objectives';
import { buildAttendanceTools } from '../../src/attendance/tools';
import { resolveAttendance } from '../../src/rules/contract';
import type { BotConfig } from '../../src/shared/types';

const cfg = {
  business_name: 'Studio Lumi',
  catalog_items: [
    {
      id: 'ebook',
      kind: 'digital',
      pricing: 'free',
      name: 'E-book de cuidados',
      note: 'Guia rápido em PDF',
      checkout_url: 'https://example.test/ebook',
      fulfillment: 'Download na hora',
    },
  ],
} as BotConfig;
const rule = {
  objective_type: 'sell_link',
  steps: { products: [{ id: 'ebook' }] },
  behavior: {},
} as any;

test('Produto gratuito chega à IA como gratuito, com link de entrega e sem falar em pagamento', () => {
  const catalog = buildCatalogSection(cfg, { rule } as any, false, false).join('\n');
  assert.match(catalog, /E-book de cuidados \(Produto digital\) \[Preço: Gratuito\]/);
  assert.match(catalog, /Link de entrega: https:\/\/example\.test\/ebook/);
  const objective = buildObjectiveSection(
    cfg,
    { rule } as any,
    resolveAttendance(rule, false),
  ).join('\n');
  assert.match(objective, /Produto gratuito: não fale em pagamento/);
});

test('Aviso de pagamento só existe com Funil ligado e produto pago', () => {
  const names = (config: BotConfig, crm: boolean) =>
    buildAttendanceTools({
      config,
      rule,
      modules: { agenda: false, crm, followup: false, tracking: false } as any,
      allowCatalogActions: false,
      canBookCatalog: false,
      simulation: false,
    }).map((tool) => tool.name);
  assert.ok(!names(cfg, true).includes('registrar_pagamento_informado'));
  const paid = {
    ...cfg,
    catalog_items: [{ ...cfg.catalog_items![0], pricing: 'paid', price: '19.90' }],
  } as BotConfig;
  assert.ok(names(paid, true).includes('registrar_pagamento_informado'));
  assert.ok(!names(paid, false).includes('registrar_pagamento_informado'));
});
