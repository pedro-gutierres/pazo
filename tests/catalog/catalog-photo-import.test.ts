import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractCatalogFromPhoto,
  parsePhotoImportDrafts,
} from '../../src/catalog/catalog-photo-import';
import type { Env } from '../../src/shared/types';

test('parsePhotoImportDrafts limpa bloco Markdown e sanitiza preços e durações', () => {
  const raw =
    '```json\n{"items":[{"name":"Corte degradê","description":"Com acabamento","category":"Cabelo","price_cents":4500,"duration_minutes":30},{"name":"X","price_cents":-10},{"name":"Barba","price_cents":3500,"duration_minutes":20}]}\n```';
  const drafts = parsePhotoImportDrafts(raw);
  assert.deepEqual(drafts, [
    {
      name: 'Corte degradê',
      description: 'Com acabamento',
      category: 'Cabelo',
      price_cents: 4500,
      duration_minutes: 30,
    },
    {
      name: 'Barba',
      description: '',
      category: '',
      price_cents: 3500,
      duration_minutes: 20,
    },
  ]);
});

test('extractCatalogFromPhoto rejeita MIME inválido, imagem vazia e falha fechado sem chave da IA', async () => {
  const env = {} as Env;
  await assert.rejects(
    () =>
      extractCatalogFromPhoto({
        env,
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: 'application/pdf',
        page: { page: 'services', vertical: 'agenda' },
      }),
    /JPG, PNG ou WebP/,
  );
  await assert.rejects(
    () =>
      extractCatalogFromPhoto({
        env,
        bytes: new Uint8Array([]),
        mimeType: 'image/jpeg',
        page: { page: 'products', vertical: 'store' },
      }),
    /até 5 MB/,
  );
  await assert.rejects(
    () =>
      extractCatalogFromPhoto({
        env,
        bytes: new Uint8Array([0xff, 0xd8, 0xff]),
        mimeType: 'image/jpeg',
        page: { page: 'services', vertical: 'agenda' },
      }),
    /leitura de fotos ainda não está pronta/i,
  );
});

test('extractCatalogFromPhoto lê resposta JSON da visão da IA e devolve rascunhos revisáveis', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({
      stop_reason: 'end_turn',
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            items: [
              {
                name: 'Escova modelada',
                description: 'Cabelos médios ou longos',
                category: 'Cabelos',
                price_cents: 8500,
                duration_minutes: 45,
              },
            ],
          }),
        },
      ],
    })) as typeof fetch;
  try {
    const result = await extractCatalogFromPhoto({
      env: { ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: 'claude-haiku-5-5' } as Env,
      bytes: new Uint8Array([137, 80, 78, 71]),
      mimeType: 'image/png',
      page: { page: 'services', vertical: 'agenda' },
    });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].name, 'Escova modelada');
    assert.equal(result.items[0].price_cents, 8500);
    assert.equal(result.items[0].duration_minutes, 45);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
