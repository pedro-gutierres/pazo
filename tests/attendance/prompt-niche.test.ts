import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSystemPromptParts } from '../../src/attendance/prompt';
import { simulationConfig } from '../../src/attendance/simulation/simulation-ai';
import { buildAttendanceTools } from '../../src/attendance/engine/tools';
import { resolveNichePack } from '../../src/shared/niche-packs';
import type { BotConfig } from '../../src/shared/types';

// Seção do nicho no prompt: fatos das respostas, jeito de atender e casos graves, iguais em produção
// e no simulador.

const dentist = resolveNichePack('agenda_services', 'dentist');
const salon = resolveNichePack('agenda_services', 'salon');

const dentistConfig: BotConfig = {
  business_name: 'Sorriso Claro',
  niche_answers: {
    insurance: true,
    insurance_names: 'Amil, Bradesco Dental',
    doctor_name: 'Dra. Ana',
    council_number: 'CRO-SP 12345',
  },
};

const section = (prompt: string) => {
  const start = prompt.indexOf('JEITO DESTE NEGÓCIO');
  return prompt.slice(start, prompt.indexOf('\n\n', start));
};

test('prompt do dentista contém os casos graves e o convênio informado', () => {
  const { staticPrompt } = buildSystemPromptParts(
    dentistConfig,
    { nichePack: dentist },
    'whatsapp',
  );
  assert.match(staticPrompt, /JEITO DESTE NEGÓCIO/);
  assert.match(staticPrompt, /Convênios aceitos: Amil, Bradesco Dental\./);
  assert.match(staticPrompt, /CRO do responsável: CRO-SP 12345\./);
  assert.match(staticPrompt, /grave=true/);
  assert.match(staticPrompt, /sangramento que não para/);
  assert.match(staticPrompt, /medo de dentista/);
});

test('prompt do salão não contém nada de saúde', () => {
  const { staticPrompt } = buildSystemPromptParts(
    { business_name: 'Studio Bela', niche_answers: { sells_products: true } },
    { nichePack: salon },
    'whatsapp',
  );
  assert.match(staticPrompt, /salão de beleza/);
  assert.doesNotMatch(staticPrompt, /convênio|CRO|diagnóstico|dentista/i);
});

test('negócio sem nicho pronto não ganha a seção do nicho', () => {
  const base = resolveNichePack('agenda_services', null);
  const { staticPrompt } = buildSystemPromptParts(
    { business_name: 'X' },
    { nichePack: base },
    'whatsapp',
  );
  assert.doesNotMatch(staticPrompt, /JEITO DESTE NEGÓCIO/);
});

test('simulador e produção montam a mesma seção do nicho', () => {
  const production = buildSystemPromptParts(
    dentistConfig,
    { nichePack: dentist },
    'whatsapp',
  ).staticPrompt;
  const simulation = buildSystemPromptParts(
    simulationConfig(dentistConfig),
    {
      nichePack: dentist,
      simulation: true,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(simulation, /Convênios aceitos: Amil, Bradesco Dental\./);
  assert.equal(section(simulation), section(production));
});

test('transferir_para_equipe tem o campo grave', () => {
  const tools = buildAttendanceTools({
    catalog: [],
    rule: null,
    modules: { agenda: true } as never,
    allowCatalogActions: false,
    canBookCatalog: false,
  } as never);
  const handoff = tools.find((tool) => tool.name === 'transferir_para_equipe');
  assert.ok(handoff);
  const { properties } = handoff.input_schema as {
    properties: Record<string, { type: string }>;
  };
  assert.equal(properties.grave?.type, 'boolean');
  assert.match(handoff.description, /nunca porque não sabe/i);
});
