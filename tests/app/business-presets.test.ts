import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  BUSINESS_PRESETS,
  CREATABLE_PRESET_IDS,
  PRESET_IDS,
  isCreatablePresetId,
  presetCatalogVerticals,
  presetVerticalSql,
  presetVerticals,
} from '../../src/shared/business-presets';
import {
  choosePreset,
  emptyBusinessSheet,
  type DecisiveField,
} from '../../src/shared/business-sheet';
import { VERTICAL_CLIENT_REGISTRY, VERTICAL_IDS } from '../../src/shared/vertical-contract';
import {
  CASES,
  KEYS,
  sheetFrom,
  type CreationCase,
  type Expected,
  type Short,
} from '../helpers/creation-cases';

// Camada sem IA da coleção de casos (ficha → modelo). O teste confere que só campos com
// resposta são perguntados e que os campos que o documento manda perguntar são perguntados.

function run(entry: CreationCase): {
  result: Expected;
  asked: DecisiveField[];
} {
  let sheet = sheetFrom(entry.first, entry.doubtful);
  const asked: DecisiveField[] = [];
  for (let turn = 0; turn < 10; turn += 1) {
    const choice = choosePreset(sheet);
    if (choice.kind === 'preset') return { result: choice.preset, asked };
    if (choice.kind === 'out') return { result: `out:${choice.reason}`, asked };
    const key = (Object.keys(KEYS) as (keyof Short)[]).find((k) => KEYS[k] === choice.field);
    assert.ok(key, `campo desconhecido ${choice.field}`);
    const answer = entry.answers?.[key];
    assert.notEqual(
      answer,
      undefined,
      `caso ${entry.id} (${entry.phrase}): pergunta inesperada sobre ${choice.field}`,
    );
    asked.push(choice.field);
    sheet = sheetFrom({ [key]: answer }, [], sheet);
  }
  assert.fail(`caso ${entry.id}: perguntas sem fim`);
}

test('Criação: cada caso da coleção chega ao resultado esperado só com as perguntas certas', () => {
  for (const entry of CASES) {
    const { result, asked } = run(entry);
    assert.equal(result, entry.expect, `caso ${entry.id} (${entry.phrase})`);
    for (const field of entry.docAsks ?? []) {
      assert.ok(asked.includes(field), `caso ${entry.id}: deveria perguntar ${field}`);
    }
    assert.ok(asked.length <= 6, `caso ${entry.id}: passou do teto de perguntas`);
  }
});

test('Criação: o campo decisivo é perguntado antes do nome e da equipe', () => {
  assert.deepEqual(choosePreset(emptyBusinessSheet()), {
    kind: 'ask',
    field: 'closes_by',
  });
  const sheet = sheetFrom({ c: 'order' });
  assert.deepEqual(choosePreset(sheet), { kind: 'ask', field: 'offer' });
});

test('Criação: no teto, certeza média vale e campos sem resposta ficam no padrão', () => {
  const sheet = sheetFrom({ c: 'appointment', n: 'Studio' }, ['c']);
  assert.deepEqual(choosePreset(sheet, { final: true }), {
    kind: 'preset',
    preset: 'agenda_services',
  });
  assert.deepEqual(choosePreset(sheetFrom({ c: 'order', n: 'Lanches' }), { final: true }), {
    kind: 'preset',
    preset: 'orders_menu',
  });
});

test('Criação: resposta vaga ("oi") nunca vira negócio, e sem nome não se cria nada', () => {
  assert.deepEqual(choosePreset(emptyBusinessSheet()), {
    kind: 'ask',
    field: 'closes_by',
  });
  assert.deepEqual(choosePreset(emptyBusinessSheet(), { final: true }), {
    kind: 'out',
    reason: 'unsupported',
  });
  assert.deepEqual(choosePreset(sheetFrom({ c: 'link' }), { final: true }), {
    kind: 'ask',
    field: 'name',
  });
});

test('Modelos: receitas coerentes com o registro de tipos e com os vocabulários', () => {
  const coveredNiches = new Set<string>();
  for (const id of CREATABLE_PRESET_IDS) {
    const recipe = BUSINESS_PRESETS[id];
    assert.equal(recipe.id, id);
    assert.ok(VERTICAL_IDS.includes(recipe.vertical));
    assert.ok(recipe.offerPages.length > 0, `${id} precisa de uma página de oferta`);
    assert.equal(presetVerticals(id)[0], recipe.vertical);
    for (const vertical of presetCatalogVerticals(id)) assert.ok(VERTICAL_IDS.includes(vertical));
    const known = VERTICAL_CLIENT_REGISTRY[recipe.vertical].nicheTemplates.map((t) => t.id);
    for (const niche of recipe.nicheTemplates) {
      assert.ok(known.includes(niche), `${id}: vocabulário ${niche} não é de ${recipe.vertical}`);
      coveredNiches.add(`${recipe.vertical}:${niche}`);
    }
  }
  for (const vertical of VERTICAL_IDS) {
    for (const niche of VERTICAL_CLIENT_REGISTRY[vertical].nicheTemplates) {
      assert.ok(
        coveredNiches.has(`${vertical}:${niche.id}`),
        `vocabulário ${vertical}:${niche.id} não pertence a nenhum modelo`,
      );
    }
  }
  for (const id of PRESET_IDS) {
    if (!isCreatablePresetId(id)) assert.equal(id, 'quotes_services');
  }
});

test('Modelos: a coluna gerada tenants.vertical usa a mesma projeção das receitas', () => {
  const schema = fs.readFileSync('migrations/0001_schema.sql', 'utf8');
  const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();
  assert.ok(
    normalize(schema).includes(
      `vertical TEXT GENERATED ALWAYS AS (${normalize(presetVerticalSql('preset_id'))}) VIRTUAL`,
    ),
    'atualize a coluna gerada tenants.vertical para a projeção de presetVerticalSql',
  );
  const check = `preset_id IN (${CREATABLE_PRESET_IDS.map((id) => `'${id}'`).join(',')})`;
  assert.ok(normalize(schema).includes(check), 'CHECK de tenants.preset_id desatualizado');
});
