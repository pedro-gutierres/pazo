// Roda conversas de teste contra o motor real de atendimento (API do Claude) e grava as
// transcrições, para comparar o jeito de responder antes e depois de mudar o prompt.
// Uso: npx esbuild scripts/eval-attendance.ts --bundle --platform=node --format=esm --outfile=<tmp>/eval.mjs
//      node <tmp>/eval.mjs <pasta-de-saida> [rótulo] [cenário...]
// Custa crédito de API: cada fala do cliente é uma chamada (≈ 20 chamadas no total).
import fs from 'node:fs';
import path from 'node:path';
import { runAttendanceEngine, type AttendanceRuntime } from '../src/attendance/engine/engine';
import { defaultWorkspaceModules } from '../src/account/workspace-modules';
import type { RuleDefinition } from '../src/rules/contract';
import type { BotConfig, Env, ProfessionalRecord } from '../src/shared/types';
import type { ChatTurn } from '../src/shared/claude';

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
  CLAUDE_MODEL: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
  CLAUDE_EFFORT: process.env.CLAUDE_EFFORT || 'low',
} as unknown as Env;

const studio = {
  business_name: 'Studio Lumi',
  team_structure: 'team',
  service_mode: 'in_person',
  has_physical_address: true,
  address: 'Rua das Acácias, 120 - Pinheiros, São Paulo',
  hours: 'Terça a sábado, 9h às 19h',
  holiday_service: false,
  procedure_items: [
    {
      id: 'limpeza',
      name: 'Limpeza de pele profunda',
      checked: true,
      duration: '60 min',
      price: '180',
      currency: 'BRL',
      note: 'Inclui extração, máscara calmante e protetor solar. Indicada a cada 30 a 45 dias.',
      modality: 'presencial',
    },
    {
      id: 'sobrancelha',
      name: 'Design de sobrancelha',
      checked: true,
      duration: '30 min',
      price: '70',
      currency: 'BRL',
      modality: 'presencial',
    },
  ],
} as unknown as BotConfig;

const studioTeam = [
  { name: 'Júlia', working_days: '[2,3,4,5,6]', start_hour: '09:00', end_hour: '19:00' },
  { name: 'Marina', working_days: '[2,3,4,5,6]', start_hour: '09:00', end_hour: '19:00' },
].map((pro, index) => ({
  ...pro,
  id: index + 1,
  tenant_id: 'eval',
  cro_crm: null,
  break_start: '12:00',
  break_end: '13:00',
  color: '#000000',
  active: 1,
  created_at: '2026-01-01',
})) as ProfessionalRecord[];

const mentoria = {
  business_name: 'Ana Prado Mentoria',
  team_structure: 'solo',
  solo_identity_mode: 'brand',
  solo_profile_name: 'Ana Prado',
  service_mode: 'online',
  has_physical_address: false,
  hours: 'Segunda a sexta, 9h às 18h',
  procedure_items: [
    {
      id: 'mentoria',
      name: 'Mentoria Vendas no Instagram (3 meses)',
      checked: true,
      price: '2400',
      currency: 'BRL',
      note: '12 encontros semanais ao vivo, grupo de apoio e revisão de perfil. Para quem já vende e quer escalar.',
      modality: 'online',
    },
  ],
} as unknown as BotConfig;

const cafe = {
  business_name: 'Café Serra Alta',
  team_structure: 'team',
  service_mode: 'online',
  has_physical_address: false,
  hours: 'Segunda a sexta, 8h às 17h',
  procedure_items: [
    {
      id: 'catuai',
      name: 'Catuaí Amarelo 250g',
      checked: true,
      kind: 'physical',
      pricing: 'paid',
      price: '49.90',
      currency: 'BRL',
      note: 'Torra média. Notas de caramelo e chocolate ao leite, corpo encorpado e baixa acidez.',
      fulfillment: 'Envio em até 2 dias úteis para todo o Brasil.',
      checkout_url: 'https://example.com/catuai',
    },
    {
      id: 'geisha',
      name: 'Geisha Microlote 250g',
      checked: true,
      kind: 'physical',
      pricing: 'paid',
      price: '89.90',
      currency: 'BRL',
      note: 'Torra clara. Floral, notas de jasmim e frutas cítricas, acidez brilhante.',
      fulfillment: 'Envio em até 2 dias úteis para todo o Brasil.',
      checkout_url: 'https://example.com/geisha',
    },
  ],
} as unknown as BotConfig;

const scheduleRule = {
  objective_type: 'schedule_service',
  steps: { service_ids: ['limpeza', 'sobrancelha'] },
} as RuleDefinition;
const qualifyRule = {
  objective_type: 'qualify_handoff',
  steps: {
    attendance_mode: 'chat',
    qualification_questions: [
      'Você já vende pelo Instagram? Quanto fatura por mês, mais ou menos?',
      'Qual é hoje o seu maior desafio para vender mais?',
    ],
  },
} as RuleDefinition;
const sellRule = {
  objective_type: 'sell_link',
  steps: { products: [{ id: 'catuai' }, { id: 'geisha' }] },
} as RuleDefinition;

interface Scenario {
  id: string;
  title: string;
  config: BotConfig;
  rule: RuleDefinition;
  turns: string[];
  professionals?: ProfessionalRecord[];
}

const scenarios: Scenario[] = [
  {
    id: 'preco-objecao',
    title: 'Estética: preço, objeção e horário',
    config: studio,
    rule: scheduleRule,
    professionals: studioTeam,
    turns: [
      'oi',
      'quanto custa a limpeza de pele?',
      'nossa, achei meio caro',
      'tem horário sábado de manhã?',
    ],
  },
  {
    id: 'robo',
    title: 'Estética: “isso é robô?”',
    config: studio,
    rule: scheduleRule,
    professionals: studioTeam,
    turns: ['boa tarde, isso é robô?', 'prefiro falar com uma pessoa de verdade'],
  },
  {
    id: 'pressa',
    title: 'Estética: cliente com pressa',
    config: studio,
    rule: scheduleRule,
    professionals: studioTeam,
    turns: ['preciso fazer a sobrancelha hoje ainda, consegue?'],
  },
  {
    id: 'qualificacao',
    title: 'Mentoria: lead de anúncio',
    config: mentoria,
    rule: qualifyRule,
    turns: [
      'vi seu anúncio, como funciona a mentoria?',
      'vendo sim, uns 8 mil por mês',
      'meu problema é que posto todo dia e ninguém compra',
      'e quanto custa?',
    ],
  },
  {
    id: 'recomendacao',
    title: 'Café: pedido de recomendação',
    config: cafe,
    rule: sellRule,
    turns: ['qual café vocês recomendam pra quem toma com leite?', 'fechou, quero esse'],
  },
  {
    id: 'reclamacao',
    title: 'Café: cliente chateada com atraso',
    config: cafe,
    rule: sellRule,
    turns: ['bom dia. comprei semana passada e até agora nada, to bem chateada'],
  },
];

const baseRuntime: AttendanceRuntime = {
  proposeMeeting: async () => ({ ok: false, message: 'Sem horários no teste.' }),
  bookAppointment: async (input) => ({
    ok: true,
    message: 'Agendamento registrado.',
    scheduledAt: input.scheduledAt,
    formattedTime: input.scheduledAt,
  }),
  confirmAppointment: async () => ({ ok: true, message: 'Confirmado.' }),
  recordCrm: async () => {},
};

async function runScenario(scenario: Scenario) {
  const history: ChatTurn[] = [];
  const answered: number[] = [];
  const qualify = scenario.rule.objective_type === 'qualify_handoff';
  const runtime: AttendanceRuntime = {
    ...baseRuntime,
    qualification: qualify
      ? {
          answered,
          save: async ({ question_id }) => {
            if (!answered.includes(question_id)) answered.push(question_id);
            return true;
          },
        }
      : undefined,
  };
  for (const [index, text] of scenario.turns.entries()) {
    // Em produção, a qualificação recebe as mensagens numeradas para registrar evidências.
    history.push({ role: 'user', content: qualify ? `[Mensagem ${index + 1}] ${text}` : text });
    const result = await runAttendanceEngine({
      env,
      mode: 'production',
      channel: 'whatsapp',
      config: scenario.config,
      rule: scenario.rule,
      modules: { ...defaultWorkspaceModules },
      allowCatalogActions: false,
      canBookCatalog: false,
      nowBrasiliaStr: 'Quinta-feira, 03/12/2026 às 15:40',
      existingAppointments: [],
      professionals: scenario.professionals ?? [],
      history: [...history],
      contactMessage: text,
      runtime: { ...runtime, qualification: runtime.qualification && { ...runtime.qualification, answered: [...answered] } },
    });
    const reply = result?.reply ?? '(sem resposta)';
    const extras = [
      result?.handoff && `[transferiu para a equipe: ${result.handoff}]`,
      result?.followUpLink && `[link: ${result.followUpLink}]`,
    ].filter(Boolean);
    history.push({ role: 'assistant', content: [reply, ...extras].join('\n') });
    // Em produção a IA pausa quando a conversa vai para a equipe.
    if (result?.handoff) break;
  }
  return history;
}

const [outDir, label = 'run', ...only] = process.argv.slice(2);
if (!outDir) throw new Error('Informe a pasta de saída.');
if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY ausente em .dev.vars.');
fs.mkdirSync(outDir, { recursive: true });
const selected = only.length ? scenarios.filter((s) => only.includes(s.id)) : scenarios;
const results = await Promise.all(
  selected.map(async (scenario) => ({
    id: scenario.id,
    title: scenario.title,
    turns: await runScenario(scenario).catch((error) => [
      { role: 'assistant' as const, content: `(erro: ${error})` },
    ]),
  })),
);
fs.writeFileSync(path.join(outDir, `${label}.json`), JSON.stringify(results, null, 2));
for (const { title, turns } of results) {
  console.log(`\n### ${title}`);
  for (const turn of turns) console.log(`${turn.role === 'user' ? 'Cliente' : 'IA'}: ${turn.content.replace(/^\[Mensagem \d+\] /, '')}`);
}
