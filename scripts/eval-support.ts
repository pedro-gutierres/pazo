// Faz perguntas de teste ao assistente de suporte do Pazo (API do Claude) e imprime as respostas,
// para comparar versões do prompt. Custa crédito de API: uma chamada por pergunta.
// Uso: npx esbuild scripts/eval-support.ts --bundle --platform=node --format=esm --outfile=<tmp>/support.mjs
//      node <tmp>/support.mjs
import fs from 'node:fs';
import { askSupportAssistant } from '../src/support/ai';
import type { Env } from '../src/shared/types';

const vars = Object.fromEntries(
  fs
    .readFileSync('.dev.vars', 'utf8')
    .split('\n')
    .map((line) => line.match(/^([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => [match[1], match[2]]),
);
const env = {
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || vars.ANTHROPIC_API_KEY,
  SUPPORT_CLAUDE_MODEL: process.env.SUPPORT_CLAUDE_MODEL || vars.SUPPORT_CLAUDE_MODEL,
  CLAUDE_MODEL: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
  SUPPORT_WHATSAPP: '+5521900000000',
} as unknown as Env;

const questions: [screen: string, question: string][] = [
  ['overview', 'como faço pra IA começar a responder no meu whatsapp?'],
  ['crm', 'o que é follow-up?'],
  ['regras', 'quero que a IA mande os leads qualificados pro meu closer, dá?'],
  ['tracking', 'configurei a capi mas não sei se ta funcionando'],
  ['agenda', 'não acho onde muda minha senha'],
  ['regras', 'a ia ta falando o preço errado pros clientes'],
  ['plan', 'fui cobrado duas vezes esse mês, quero falar com alguém'],
];

const answers = await Promise.all(
  questions.map(([screen, question]) =>
    askSupportAssistant(env, [{ role: 'user', content: question }], screen).catch(
      (error) => `(erro: ${error})`,
    ),
  ),
);
questions.forEach(([screen, question], index) => {
  console.log(`\n### [${screen}] ${question}\n${answers[index]}`);
});
