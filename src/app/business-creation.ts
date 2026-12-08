import * as v from 'valibot';
import { createWorkspace, rebuildEmptyWorkspace, type WorkspaceCreateInput } from '../account';
import { initAgendaConfigStatement } from '../agenda';
import {
  BUSINESS_PRESETS,
  PRESET_IDS,
  getBusinessPreset,
  presetAllowsNiche,
  type PresetId,
} from '../shared/business-presets';
import {
  CREATION_MAX_FOLLOWUPS,
  DECISIVE_FIELDS,
  choosePreset,
  type BusinessSheet,
  type DecisiveField,
} from '../shared/business-sheet';
import { askClaudeJson, type ClaudeMessage } from '../shared/claude';
import { AppError } from '../shared/errors';
import type { Env, Tenant } from '../shared/types';
import { resolveNicheTemplate } from '../shared/vertical-contract';
import {
  CREATION_FIRST_QUESTION,
  creationDecisionSchema,
  creationModelOutput,
  type CreationDecision,
  type CreationModelOutput,
  type CreationQuestion,
  type CreationStepResult,
  type CreationTurn,
} from './business-creation-contract';
import { seedOrdersAttendanceStatement } from './orders';
import { seedQuotesAttendanceStatement } from './quotes';

// Perguntas de criação do negócio (Marco 3.5.2). O Sonnet só lê a conversa e preenche a ficha,
// com certeza por campo; quem decide o modelo ou a próxima pergunta é `choosePreset`, sem IA.
// Nada fica guardado no servidor: o painel reenvia a conversa a cada passo, e a ficha é refeita
// do zero, então não existe ficha para forjar. A decisão final volta assinada, e só ela cria.

const DEFAULT_ONBOARDING_MODEL = 'claude-sonnet-5-5';
const DECISION_TTL_MS = 2 * 60 * 60 * 1000;
const DECISION_CONTEXT = 'business-creation';

// --- Instrução do modelo ---------------------------------------------------------------------

function nicheLines(): string {
  return PRESET_IDS.map((id) => {
    const recipe = BUSINESS_PRESETS[id];
    const niches = recipe.nicheTemplates
      .map((niche) => `${niche} (${resolveNicheTemplate(recipe.vertical, niche)?.label ?? niche})`)
      .join(', ');
    return `- ${id}: ${niches}`;
  }).join('\n');
}

/** Instrução fixa (cacheável): muda só quando o registro de tipos muda. */
export function creationSystemPrompt(): string {
  return `Você ajuda o dono de um pequeno negócio brasileiro a montar o Pazo, uma IA que atende clientes no WhatsApp e no Instagram e fecha a venda na conversa.

Você recebe a conversa de criação (perguntas do Pazo e respostas do dono) e devolve:
1. A ficha completa do negócio, refeita do zero a partir de TODA a conversa.
2. Um rótulo curto do negócio em português ("Barbearia", "Pizzaria delivery").
3. Uma lista de perguntas: para cada campo decisivo ainda sem certeza alta (${DECISIVE_FIELDS.join(', ')}), um item com o campo, uma pergunta curta para o dono e as opções. Campo já resolvido não entra na lista.

## Certeza
Cada campo tem valor e certeza: high (o dono disse, ou é inequívoco pelo segmento), medium (provável), low (palpite), unknown (sem pista; nos campos de texto, deixe vazio; nos outros, qualquer valor, que será ignorado).
Nunca invente: na dúvida, use medium ou low. O código só aceita high, então certeza alta errada cria o negócio errado.

## Campos
- segment: o que o negócio é, em poucas palavras ("barbearia", "pizzaria", "advocacia trabalhista").
- niche: um id da lista de vocabulários abaixo que combine com o segmento, ou null se nenhum combinar.
- closes_by: como a venda FECHA na conversa do WhatsApp/Instagram:
  - appointment: marca horário (beleza, saúde, aula experimental, personal, serviço com preço fixo).
  - order: o cliente monta um pedido na conversa (comida, loja que entrega ou separa para retirar).
  - link: manda um link de compra (infoproduto, curso, loja online com checkout).
  - human: qualifica o contato e passa para um vendedor, consultor ou corretor (imobiliária, advocacia, contabilidade, seguros, energia solar, planejados, agência, mentoria com call, saúde de alto valor que passa por consultora).
  - quote: o dono faz um orçamento antes de fechar (tatuagem, reforma, pintura, marcenaria, fotógrafo de evento, buffet, gráfica, assistência que avalia antes).
  - elsewhere: o cliente fecha em outro sistema e o dono só quer respostas (agenda em outro app que ele não quer trocar, só iFood, só marketplace, restaurante só de salão com reserva em outro sistema).
  - unsupported: fora do que o Pazo faz (reserva e locação: pousada, chalé, hotel, quadra, salão de festas, estúdio por hora; hospital; supermercado com milhares de itens; indústria e distribuidora B2B; quem não vende nada).
- offer: services, products ou food (comida pronta: cardápio).
- fixed_price: só para quem pode marcar horário OU orçar. true = tem preço fixo por serviço; false = precisa avaliar antes.
- sells_products: só quando fecha por horário. true se também vende produto (cosmético, ração, e-book).
- health: true para saúde (dentista, psicólogo, nutricionista, fisioterapia, veterinário, clínica).
- delivery, pickup, preorder (encomenda com data), at_customer (atende na casa do cliente).
- team: solo (trabalha sozinho) ou team (tem mais gente atendendo).
- name: o nome do negócio, só se o dono disse. Nunca invente nome.
- city, address, hours: só o que o dono disse.

## Regras de decisão
- Tatuagem, reforma, pintura, planejados sob medida, fotógrafo de evento e buffet são sempre quote, com certeza high, sem perguntar preço fixo.
- Assistência técnica, oficina, eletricista, gráfica: quem decide é o dono. Pergunte fixed_price ("o que mais chega pelo WhatsApp: serviço com preço fixo ou que precisa avaliar?"). Preço fixo vira appointment; avaliar vira quote.
- Encomenda nunca muda closes_by: confeitaria, bolo, salgado para festa e cesta são order com preorder = true.
- Restaurante com salão e delivery próprio é order. Pousada com restaurante que faz delivery é order (só o delivery entra).
- Academia, idiomas, música, autoescola, reforço: appointment para aula experimental, se o dono quer que a IA marque. Escola que só quer vender matrícula é unsupported.
- Saúde de alto valor (harmonização, implante, cirurgia plástica, transplante capilar): se a IA marca a avaliação, appointment; se passa por consultora, human. Se não está claro, pergunte.
- Infoproduto e loja online que manda link: link. Loja que fecha na conversa e entrega ou separa: order com offer = products.
- Dois negócios sem relação ("barbearia e loja de roupa"): pergunte qual montar agora; o outro vem depois.
- sells_products só se pergunta quando o segmento costuma vender produto (barbearia, estética, pet, nutrição). Para psicólogo, advogado e parecidos, sells_products = false com certeza high.
- elsewhere exige certeza: antes de dar high, confirme uma vez como o cliente fecha. Se a primeira resposta já diz claramente que fecha em outro sistema e não quer trocar, pode dar high direto.
- unsupported por reserva, locação, hospital, supermercado ou indústria pode ser high direto.
- Resposta vaga ("oi", "quero ganhar dinheiro"): closes_by unknown; a pergunta de closes_by reformula com exemplos.
- O que o dono já disse nunca é perguntado de novo.

## Vocabulários (niche) por modelo
${nicheLines()}

## Perguntas
- Português do Brasil, tom de uma pessoa que trabalha com o dono, frases curtas, uma ideia por pergunta.
- Nunca use as palavras modelo, tipo, vertical, preset, módulo, sistema, configurar.
- Quando couber, dê de 2 a 4 opções curtas (o dono também pode escrever outra coisa). Para name, sem opções.
- Pergunta de closes_by: sobre como o cliente fecha com ele pelo WhatsApp ("Quando alguém te chama no WhatsApp, o que acontece até fechar?").
- Pergunta de team: "Você atende sozinho ou tem mais gente com você?".`;
}

// --- Esquema JSON da resposta (structured outputs) --------------------------------------------

// Sem união de tipos no esquema: a API limita quantos campos podem ter `null` e o tamanho da
// gramática compilada. Certeza `unknown` quer dizer sem valor (o valor enviado é ignorado), texto
// vazio também, e pergunta com texto vazio quer dizer nenhuma pergunta.
function fieldSchema(value: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['value', 'certainty'],
    properties: {
      value,
      certainty: { type: 'string', enum: ['high', 'medium', 'low', 'unknown'] },
    },
  };
}

const STRING = { type: 'string' };
const BOOLEAN = { type: 'boolean' };

const SHEET_SCHEMA_FIELDS: Record<keyof BusinessSheet, Record<string, unknown>> = {
  segment: STRING,
  niche: STRING,
  closes_by: {
    type: 'string',
    enum: ['appointment', 'order', 'link', 'human', 'quote', 'elsewhere', 'unsupported'],
  },
  offer: { type: 'string', enum: ['services', 'products', 'food'] },
  fixed_price: BOOLEAN,
  sells_products: BOOLEAN,
  health: BOOLEAN,
  delivery: BOOLEAN,
  pickup: BOOLEAN,
  preorder: BOOLEAN,
  at_customer: BOOLEAN,
  team: { type: 'string', enum: ['solo', 'team'] },
  name: STRING,
  city: STRING,
  address: STRING,
  hours: STRING,
};

// As perguntas vão numa lista (cada item diz o campo): um objeto por campo decisivo deixava a
// gramática compilada grande demais para a API.
const QUESTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['field', 'text', 'options'],
  properties: {
    field: { type: 'string', enum: [...DECISIVE_FIELDS] },
    text: STRING,
    options: { type: 'array', items: STRING },
  },
};

export const CREATION_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['sheet', 'label', 'questions'],
  properties: {
    sheet: {
      type: 'object',
      additionalProperties: false,
      required: Object.keys(SHEET_SCHEMA_FIELDS),
      properties: Object.fromEntries(
        Object.entries(SHEET_SCHEMA_FIELDS).map(([key, value]) => [key, fieldSchema(value)]),
      ),
    },
    label: STRING,
    questions: { type: 'array', items: QUESTION_SCHEMA },
  },
};

// --- Perguntas de reserva (quando o modelo não escreveu a do campo escolhido) -----------------

const FALLBACK_QUESTIONS: Record<DecisiveField, Omit<CreationQuestion, 'field'>> = {
  closes_by: {
    text: 'Quando um cliente te chama no WhatsApp, o que acontece até fechar?',
    options: ['Marca um horário', 'Faz um pedido', 'Compra por um link', 'Peço um orçamento'],
  },
  offer: {
    text: 'O que o cliente pede para você?',
    options: ['Comida', 'Produtos', 'Serviços'],
  },
  fixed_price: {
    text: 'O que mais chega pelo WhatsApp: serviço com preço fixo ou que precisa avaliar antes?',
    options: ['Preço fixo', 'Preciso avaliar antes'],
  },
  sells_products: {
    text: 'Você também vende produtos para seus clientes?',
    options: ['Sim', 'Não'],
  },
  name: { text: 'Qual é o nome do seu negócio?', options: [] },
  team: {
    text: 'Você atende sozinho ou tem mais gente com você?',
    options: ['Sozinho', 'Tenho equipe'],
  },
};

function questionFor(field: DecisiveField, output: CreationModelOutput): CreationQuestion {
  const written = output.questions[field];
  const base = written?.text ? written : FALLBACK_QUESTIONS[field];
  return {
    text: base.text,
    options: field === 'name' ? [] : base.options.slice(0, 4),
    field,
  };
}

// --- Passo da conversa -----------------------------------------------------------------------

function transcript(turns: readonly CreationTurn[]): ClaudeMessage[] {
  const lines = turns.map(
    (turn, index) =>
      `Pergunta ${index + 1}: ${index === 0 ? CREATION_FIRST_QUESTION : turn.question}\nResposta: ${turn.answer}`,
  );
  return [
    {
      role: 'user',
      content: `Conversa de criação até aqui:\n\n${lines.join('\n\n')}`,
    },
  ];
}

export interface CreationStepOptions {
  request?: (url: string, init: RequestInit) => Promise<Response>;
}

/** A lista de perguntas do modelo vira uma pergunta (ou `null`) por campo decisivo. */
function questionsByField(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const output = raw as { questions?: unknown };
  const list = Array.isArray(output.questions)
    ? (output.questions as Record<string, unknown>[])
    : [];
  const questions = Object.fromEntries(
    DECISIVE_FIELDS.map((field) => {
      const item = list.find(
        (entry) => typeof entry?.field === 'string' && entry.field.toLowerCase() === field,
      );
      return [field, item ? { text: item.text, options: item.options } : null];
    }),
  );
  return { ...output, questions };
}

export async function readCreationSheet(
  env: Env,
  turns: readonly CreationTurn[],
  options: CreationStepOptions = {},
): Promise<CreationModelOutput> {
  const raw = await askClaudeJson(
    env,
    {
      model: env.CLAUDE_ONBOARDING_MODEL?.trim() || DEFAULT_ONBOARDING_MODEL,
      effort: 'low',
      schema: CREATION_OUTPUT_SCHEMA,
      channel: 'onboarding',
      request: options.request,
    },
    creationSystemPrompt(),
    transcript(turns),
  );
  const parsed = v.safeParse(creationModelOutput, questionsByField(raw));
  if (!parsed.success) {
    throw new AppError(502, 'CREATION_UNREADABLE', 'Não entendi direito. Pode contar de novo?');
  }
  return parsed.output;
}

/** Ficha → decisão. Puro: a mesma ficha sempre dá o mesmo passo. */
export function decideCreationStep(
  output: CreationModelOutput,
  followups: number,
): CreationStepResult | { kind: 'create'; preset: PresetId } {
  // Nome em branco não é nome: volta para a pergunta do nome.
  const sheet: BusinessSheet = output.sheet.name.value?.trim()
    ? output.sheet
    : { ...output.sheet, name: { value: null, certainty: 'unknown' } };
  const final = followups >= CREATION_MAX_FOLLOWUPS;
  const choice = choosePreset(sheet, { final });
  if (choice.kind === 'out') return { kind: 'out', reason: choice.reason };
  if (choice.kind === 'ask') {
    return {
      kind: 'ask',
      question: questionFor(choice.field, output),
      asked: followups + 1,
      max: CREATION_MAX_FOLLOWUPS,
    };
  }
  return { kind: 'create', preset: choice.preset };
}

function known(field: { value: string | null }): string | undefined {
  const value = field.value?.trim();
  return value ? value : undefined;
}

/** Monta a decisão que cria o negócio a partir da ficha já decidida. */
export function creationDecisionFrom(
  output: CreationModelOutput,
  preset: PresetId,
  now = Date.now(),
): CreationDecision {
  const sheet = output.sheet;
  const niche = known(sheet.niche) ?? null;
  const recipe = getBusinessPreset(preset);
  const health = sheet.health.value === true && presetAllowsNiche(preset, 'health_clinic');
  const nicheTemplate = presetAllowsNiche(preset, niche) ? niche : health ? 'health_clinic' : null;
  const place = [known(sheet.address), known(sheet.city)].filter(Boolean).join(' · ');
  const atCustomer = sheet.at_customer.value === true && recipe.vertical === 'agenda';
  return {
    v: 1,
    exp: now + DECISION_TTL_MS,
    preset_id: preset,
    niche_template: nicheTemplate,
    name: (known(sheet.name) ?? '').slice(0, 120),
    team_structure: sheet.team.value,
    profile: {
      ...(known(sheet.segment) ? { business_description: known(sheet.segment) } : {}),
      ...(place ? { address: place.slice(0, 300) } : {}),
      ...(known(sheet.hours) ? { hours: known(sheet.hours) } : {}),
      ...(atCustomer ? { service_location_details: 'Atende na casa do cliente.' } : {}),
    },
    options: {
      delivery: sheet.delivery.value,
      pickup: sheet.pickup.value,
      preorder: sheet.preorder.value,
    },
  };
}

export async function runCreationStep(
  env: Env,
  turns: readonly CreationTurn[],
  options: CreationStepOptions = {},
): Promise<CreationStepResult> {
  const secret = decisionSecret(env);
  const output = await readCreationSheet(env, turns, options);
  const step = decideCreationStep(output, turns.length - 1);
  if (step.kind !== 'create') return step;
  const decision = creationDecisionFrom(output, step.preset);
  return {
    kind: 'ready',
    decision: await signCreationDecision(secret, decision),
    name: decision.name,
    label: output.label.trim() || decision.name,
  };
}

// --- Decisão assinada --------------------------------------------------------------------------

function decisionSecret(env: Env): string {
  const secret = env.AUTH_SECRET?.trim();
  if (!secret) throw new AppError(503, 'CREATION_UNAVAILABLE', 'Não consegui começar agora.');
  return secret;
}

const encoder = new TextEncoder();

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function decisionKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signCreationDecision(
  secret: string,
  decision: CreationDecision,
): Promise<string> {
  const payload = base64Url(encoder.encode(JSON.stringify(decision)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    await decisionKey(secret),
    encoder.encode(`${DECISION_CONTEXT}.${payload}`),
  );
  return `${payload}.${base64Url(new Uint8Array(signature))}`;
}

function expiredDecision(): AppError {
  return new AppError(
    400,
    'CREATION_DECISION_INVALID',
    'Essa conversa expirou. Conte de novo com o que você trabalha.',
  );
}

export async function verifyCreationDecision(
  secret: string,
  token: string,
  now = Date.now(),
): Promise<CreationDecision> {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) throw expiredDecision();
  let valid = false;
  try {
    valid = await crypto.subtle.verify(
      'HMAC',
      await decisionKey(secret),
      fromBase64Url(signature),
      encoder.encode(`${DECISION_CONTEXT}.${payload}`),
    );
  } catch {
    valid = false;
  }
  if (!valid) throw expiredDecision();
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
  } catch {
    throw expiredDecision();
  }
  const parsed = v.safeParse(creationDecisionSchema, data);
  if (!parsed.success || parsed.output.exp < now) throw expiredDecision();
  return parsed.output;
}

// --- Criar e remontar --------------------------------------------------------------------------

function workspaceInput(decision: CreationDecision): WorkspaceCreateInput {
  return {
    name: decision.name,
    preset_id: decision.preset_id,
    niche_template: decision.niche_template,
    ...(decision.addons ? { addons: decision.addons } : {}),
    profile: decision.profile,
  };
}

function seedStatements(env: Env, decision: CreationDecision) {
  return ({ tenantId, verticals }: { tenantId: string; verticals: readonly string[] }) => [
    ...(verticals.includes('agenda') ? [initAgendaConfigStatement(env.DB, tenantId, 'pazo')] : []),
    ...(verticals.includes('orders')
      ? [
          seedOrdersAttendanceStatement(env.DB, tenantId, decision.niche_template, {
            ...(decision.options.delivery !== null
              ? { accepts_delivery: decision.options.delivery }
              : {}),
            ...(decision.options.pickup !== null
              ? { accepts_pickup: decision.options.pickup }
              : {}),
            ...(decision.options.preorder !== null
              ? { pre_order_enabled: decision.options.preorder }
              : {}),
          }),
        ]
      : []),
    ...(verticals.includes('quotes') ? [seedQuotesAttendanceStatement(env.DB, tenantId)] : []),
  ];
}

export async function createBusinessFromDecision(env: Env, userId: number, token: string) {
  const decision = await verifyCreationDecision(decisionSecret(env), token);
  const created = await createWorkspace(
    env.DB,
    userId,
    workspaceInput(decision),
    seedStatements(env, decision),
  );
  return { ...created, team_structure: decision.team_structure };
}

export async function rebuildBusinessFromDecision(
  env: Env,
  tenant: Pick<Tenant, 'id' | 'slug' | 'owner_user_id'>,
  userId: number,
  token: string,
) {
  const decision = await verifyCreationDecision(decisionSecret(env), token);
  const rebuilt = await rebuildEmptyWorkspace(
    env.DB,
    tenant,
    userId,
    workspaceInput(decision),
    seedStatements(env, decision),
  );
  return { ...rebuilt, team_structure: decision.team_structure };
}
