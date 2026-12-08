import assert from 'node:assert/strict';
import test from 'node:test';
import { runCreationStep } from '../../src/app/business-creation';
import type { CreationTurn } from '../../src/app/business-creation-contract';
import { CREATION_FIRST_QUESTION } from '../../src/app/business-creation-contract';
import { CREATION_MAX_TURNS, type DecisiveField } from '../../src/shared/business-sheet';
import type { Env } from '../../src/shared/types';
import {
  CASES,
  KEYS,
  type CreationCase,
  type Expected,
  type Short,
} from '../helpers/creation-cases';

// Camada com IA da coleção de casos (frase → ficha → modelo), rodando o Sonnet de verdade.
// Gasta crédito da API: só roda com PAZO_CREATION_EVAL=1 e ANTHROPIC_API_KEY no ambiente.
//   PAZO_CREATION_EVAL=1 ANTHROPIC_API_KEY=... node scripts/run-tests.mjs business-creation-ai
// PAZO_CREATION_EVAL_CASES=1,17a,29b roda só esses casos. Meta: 100% no modelo e nenhum caso
// fora do alvo criado.

const enabled = process.env.PAZO_CREATION_EVAL === '1' && Boolean(process.env.ANTHROPIC_API_KEY);
const only = process.env.PAZO_CREATION_EVAL_CASES?.split(',').map((id) => id.trim());

const MODEL = process.env.CLAUDE_ONBOARDING_MODEL || 'claude-sonnet-5-5';
// Preço por milhão de tokens do Sonnet 5.5 (entrada, saída, leitura e escrita de cache).
const PRICE = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 };

const SAY: { [K in keyof Short]-?: (value: NonNullable<Short[K]>) => string } = {
  c: (value) =>
    ({
      appointment: 'O cliente marca um horário comigo pela conversa.',
      order: 'O cliente faz o pedido pela conversa e eu entrego ou ele retira.',
      link: 'Eu mando o link e ele compra por lá.',
      human: 'Eu passo para um consultor ou vendedor fechar com ele.',
      quote: 'Eu faço um orçamento antes de fechar.',
      elsewhere: 'Ele fecha em outro lugar, eu só quero que a IA responda as dúvidas.',
      unsupported: 'Não vendo nada pela conversa.',
    })[value],
  o: (value) => ({ food: 'Comida', products: 'Produtos', services: 'Serviços' })[value],
  f: (value) => (value ? 'Preço fixo' : 'Preciso avaliar antes'),
  p: (value) => (value ? 'Sim, vendo produtos também' : 'Não, só serviço'),
  n: (value) => value,
  t: (value) => (value === 'solo' ? 'Sozinho' : 'Tenho equipe'),
};

const SHORT_BY_FIELD = Object.fromEntries(
  Object.entries(KEYS).map(([short, field]) => [field, short]),
) as Record<DecisiveField, keyof Short>;

function ownerAnswer(entry: CreationCase, field: DecisiveField): string | null {
  const key = SHORT_BY_FIELD[field];
  const value = entry.answers?.[key] ?? entry.first[key];
  if (value === undefined) return null;
  return (SAY[key] as (value: unknown) => string)(value);
}

interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  calls: number;
}

const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };

async function countingRequest(url: string, init: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as {
    usage?: Record<string, number>;
  } | null;
  usage.calls += 1;
  usage.input += body?.usage?.input_tokens ?? 0;
  usage.output += body?.usage?.output_tokens ?? 0;
  usage.cacheRead += body?.usage?.cache_read_input_tokens ?? 0;
  usage.cacheWrite += body?.usage?.cache_creation_input_tokens ?? 0;
  return response;
}

function cost(): number {
  return (
    (usage.input * PRICE.input +
      usage.output * PRICE.output +
      usage.cacheRead * PRICE.cacheRead +
      usage.cacheWrite * PRICE.cacheWrite) /
    1_000_000
  );
}

async function play(entry: CreationCase, env: Env) {
  const turns: CreationTurn[] = [{ question: CREATION_FIRST_QUESTION, answer: entry.say }];
  const asked: string[] = [];
  const extra: string[] = [];
  while (turns.length <= CREATION_MAX_TURNS) {
    const step = await runCreationStep(env, turns, { request: countingRequest });
    if (step.kind === 'ready') return { result: 'created', asked, extra, step };
    if (step.kind === 'out') return { result: `out:${step.reason}`, asked, extra, step };
    asked.push(step.question.field);
    const answer = ownerAnswer(entry, step.question.field);
    if (answer === null) extra.push(step.question.field);
    turns.push({ question: step.question.text, answer: answer ?? 'Não sei dizer.' });
  }
  return { result: 'sem fim', asked, extra, step: null };
}

function matches(expected: Expected, result: string, created: unknown): boolean {
  if (expected === 'quotes_services') return result === 'out:not_ready';
  if (expected.startsWith('out:')) return result === expected;
  return result === 'created' && created === expected;
}

test('Criação com IA: cada frase da coleção chega ao modelo esperado', {
  skip: enabled ? false : 'defina PAZO_CREATION_EVAL=1 e ANTHROPIC_API_KEY',
}, async () => {
  const env = {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    AUTH_SECRET: 'segredo-da-rodada-de-criacao-com-ia',
    CLAUDE_ONBOARDING_MODEL: MODEL,
  } as Env;
  const failures: string[] = [];
  const cases = CASES.filter((entry) => !only || only.includes(entry.id));
  for (const entry of cases) {
    const played = await play(entry, env);
    let created: unknown = null;
    if (played.step?.kind === 'ready') {
      const [payload] = played.step.decision.split('.');
      created = JSON.parse(Buffer.from(payload!, 'base64url').toString()).preset_id;
    }
    const ok = matches(entry.expect, played.result, created);
    console.log(
      `${ok ? '✔' : '✖'} ${entry.id.padEnd(4)} ${entry.expect.padEnd(26)} → ${String(
        created ?? played.result,
      ).padEnd(26)} perguntas: ${played.asked.join(', ') || '—'}${
        played.extra.length ? ` | fora do roteiro: ${played.extra.join(', ')}` : ''
      }`,
    );
    if (!ok) failures.push(entry.id);
  }
  console.log(
    `\n${cases.length - failures.length}/${cases.length} no modelo · ${usage.calls} chamadas · ` +
      `entrada ${usage.input} · saída ${usage.output} · cache lido ${usage.cacheRead} · ` +
      `cache escrito ${usage.cacheWrite} · custo ≈ US$ ${cost().toFixed(2)}`,
  );
  assert.deepEqual(failures, [], 'casos fora do modelo esperado');
});
