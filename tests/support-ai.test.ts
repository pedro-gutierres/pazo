import { paidFunnel, freeFunnel, handoffFunnel, salesFunnel, triageFunnel, isAttendanceClassification, attendanceClassification } from './funnel-fixtures';
import type { FunnelDefinition } from '../src/funnel-contract';
import assert from "node:assert/strict";
import test from "node:test";
import { askClaude, ClaudeRequestError, type ChatTurn } from "../src/claude";
import { assistFromCatalog } from '../src/attendance-catalog';
import { buildSystemPromptParts } from "../src/prompt";
import { askPatientSimulation } from "../src/simulation-ai";
import { answerSupportWithTitle, askSupportAssistant } from "../src/support-ai";
import { redactAssistantText } from "../src/assistant-text";
import type { Env, Tenant } from "../src/types";

const tenant: Tenant = {
  id: "tenant-private", name: "Clínica Fictícia", phone_number_id: "100000000000001",
  waba_id: "private-waba-id", access_token_enc: "private-encrypted-token", active: 1,
  paddle_customer_id: "private-paddle-id", responsible_name: "Dado Pessoal",
  bot_config: JSON.stringify({
    clinic_name: "Clínica Fictícia", hours: "Terça a sexta",
    channels: { whatsapp: { tone: "acolhedor" }, instagram: {} },
    procedure_items: [{ id: "avaliacao", name: "Avaliação", checked: true, duration: "45 min" }],
    internal_token: "out-of-scope",
  }),
};

const env = {
  ANTHROPIC_API_KEY: "whatsapp-test-key",
  CLAUDE_MODEL: "claude-haiku-5-5",
  CLAUDE_EFFORT: "low",
  DB: { prepare: () => ({ bind: () => ({ first: async () => ({
    checked_at: '2026-11-13T12:00:00.000Z', checks_json: '{"waba_webhook":"warn","phone_number_id":"ok"}',
  }) }) }) },
} as unknown as Env;

type MockReply = Record<string, unknown> | Response;
function mockClaude(reply: (body: any, headers: Headers, callNumber: number) => MockReply,
  classify: (body: any) => Response = () => attendanceClassification()) {
  let calls = 0;
  let mockError: unknown;
  const previous = globalThis.fetch;
  globalThis.fetch = (async (_input, init) => {
    try {
      assert.ok(init?.signal);
      const body = JSON.parse(String(init?.body));
      if (isAttendanceClassification(body)) return classify(body);
      const next = reply(body, new Headers(init?.headers), ++calls);
      return next instanceof Response ? next : Response.json(next);
    } catch (error) {
      mockError = error;
      throw error;
    }
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = previous; if (mockError) throw mockError; }, calls: () => calls };
}

test("support and simulation fail closed without the API key", async () => {
  const noKey = { ...env, ANTHROPIC_API_KEY: "" };
  const history = [{ role: "user" as const, content: "Olá" }];
  const notConfigured = (error: Error) => error instanceof ClaudeRequestError && error.code === "CLAUDE_SUPPORT_NOT_CONFIGURED";
  await assert.rejects(askSupportAssistant(noKey, history), notConfigured);
  await assert.rejects(askPatientSimulation(noKey, tenant, history), notConfigured);
});

test("simulation reuses saved contact behavior with fictional booking markers and without tools", async () => {
  const config = JSON.parse(tenant.bot_config);
  const business = { ...tenant, bot_config: JSON.stringify({ ...config, payment_methods: 'FORMA GLOBAL LEGADA', procedure_items: [
    { ...config.procedure_items[0], kind: 'service', pricing: 'paid', price: '100', advance_payment: true,
      payment_methods: ['Pix'], payment_instructions: 'Pague metade antes da consulta.' },
  ] }) };
  const network = mockClaude((body, headers) => {
    const prompt = body.system.map((block: any) => block.text).join("\n");
    assert.equal(headers.get("x-api-key"), "whatsapp-test-key");
    assert.equal(body.model, "claude-haiku-5-5");
    assert.equal(body.tools, undefined);
    assert.match(prompt, /Terça a sexta/);
    assert.match(prompt, /45 min/);
    assert.match(prompt, /Avaliação.*Pagamento antecipado.*Pix.*Pague metade antes da consulta/);
    assert.match(prompt, /contato fictício/);
    assert.match(prompt, /horários claramente fictícios/);
    assert.doesNotMatch(prompt, /GRADE DE HORÁRIOS ATUALIZADA|out-of-scope|FORMA GLOBAL LEGADA/);
    return { stop_reason: "end_turn", content: [{ type: "text", text: 'Este horário é um exemplo. <<<AGENDAR: {"scheduled_at":"2030-01-05 10:00"}>>> ' }] };
  });
  try {
    assert.deepEqual(await askPatientSimulation(env, business, [{ role: "user", content: "Quero agendar" }], "whatsapp", undefined,
      { objective_type: 'schedule_paid', steps: { service_ids: ['avaliacao'] } }),
      { reply: "Este horário é um exemplo.", action: "schedule" });
  } finally { network.restore(); }
});

test('Agendamento de serviço fora do funil inclui as condições cadastradas na proposta', () => {
  const item = {
    id: 'revisao', name: 'Revisão', kind: 'service', checked: true, pricing: 'paid', price: '100', currency: 'BRL', duration: '30 min',
    advance_payment: true, payment_methods: ['Pix'], payment_instructions: 'Sinal de 30% antes da revisão.',
  } as const;
  const options = {
    config: { clinic_name: 'Loja', procedure_items: [{ ...item, payment_methods: [...item.payment_methods] }] },
    funnel: null, intent: 'funnel', request: { action: 'schedule', query: 'Revisão', scheduledAt: '2099-01-02 10:00', customerName: 'Ana' },
    history: [{ role: 'user', content: 'Quero agendar uma revisão.' }], allowActions: true, canBook: true,
  } satisfies Parameters<typeof assistFromCatalog>[0];
  const proposal = assistFromCatalog(options);
  assert.ok(proposal && 'text' in proposal);
  assert.match(proposal.text, /Pagamento antecipado.*Pix.*Sinal de 30% antes da revisão/);
  assert.deepEqual(assistFromCatalog({ ...options, history: [...options.history, { role: 'assistant', content: proposal.text }, { role: 'user', content: 'Confirmo' }] }),
    { booking: { serviceId: item.id, scheduledAt: '2099-01-02 10:00', customerName: 'Ana', professionalName: undefined } });
});

test("simulação do Instagram usa o objetivo e o link do próprio canal", async () => {
  const network = mockClaude(body => {
    const prompt = body.system.map((block: any) => block.text).join("\n");
    assert.match(prompt, /Instagram Direct/);
    assert.match(prompt, /https:\/\/example\.test\/comprar/);
    assert.doesNotMatch(prompt, /Agendar horário|<<<AGENDAR:/);
    return { content: [{ type: "text", text: "Use o link de compra." }] };
  });
  try {
    assert.deepEqual(await askPatientSimulation(env, tenant, [{ role: "user", content: "Quero comprar" }], "instagram", undefined, salesFunnel),
      { reply:"Use o link de compra." });
  } finally { network.restore(); }
});

test('A simulação pode alternar entre suporte e uma nova contratação na mesma conversa', async () => {
  const intents = ['support', 'funnel', 'invalid'];
  const network = mockClaude((body, _headers, call) => {
    const prompt = body.system.map((block: { text: string }) => block.text).join('\n');
    if (call === 1) {
      assert.match(prompt, /Resolva o assunto existente/);
      assert.doesNotMatch(prompt, /example\.test\/comprar/);
      return attendanceClassification('A equipe pode verificar seu pedido.');
    }
    assert.match(prompt, /example\.test\/comprar/);
    assert.match(body.messages[0].content, /meu pedido/);
    return attendanceClassification('Vamos ver o que você quer comprar.');
  }, body => {
    assert.equal(body.messages[0].role, 'user');
    if (intents.length === 1) {
      assert.equal(body.messages.at(-1).content.length, 1200);
      assert.match(body.messages.at(-1).content, /Outra dúvida\?$/);
    }
    return attendanceClassification(intents.shift());
  });
  try {
    const history: ChatTurn[] = [{ role: 'user', content: 'O que aconteceu com meu pedido?' }];
    const support = await askPatientSimulation(env, tenant, history, 'instagram', undefined, salesFunnel);
    assert.deepEqual(support, { reply: 'A equipe pode verificar seu pedido.' });
    history.push({ role: 'assistant', content: support.reply }, { role: 'user', content: 'Quero comprar mais um kit.' });
    assert.deepEqual(await askPatientSimulation(env, tenant, history, 'instagram', undefined, salesFunnel),
      { reply: 'Vamos ver o que você quer comprar.' });
    for (let turn = 0; turn < 3; turn++) {
      history.push({ role: 'assistant', content: 'Qual kit você quer?' }, { role: 'user', content: 'Ainda estou pensando.' });
    }
    history[history.length - 1].content = 'Contexto. '.repeat(130) + 'Outra dúvida?';
    assert.match((await askPatientSimulation(env, tenant, history, 'instagram', undefined, salesFunnel)).reply, /ajuda com um pedido/);
    assert.equal(network.calls(), 2);
  } finally { network.restore(); }
});

test('O suporte geral usa a FAQ e o catálogo e deixa a pausa da IA com a equipe', async () => {
  const network = mockClaude(body => {
    const prompt = JSON.stringify(body.system);
    assert.match(prompt, /Qual é o prazo/);
    assert.match(prompt, /dados do negócio, o catálogo de produtos e serviços e as perguntas frequentes/);
    assert.match(prompt, /Avaliação/);
    assert.doesNotMatch(prompt, /<<<TRANSFERIR:/);
    return attendanceClassification('A equipe pode ajudar. <<<TRANSFERIR: {"reason":"Dúvida de entrega"}>>>');
  }, () => attendanceClassification('support'));
  try {
    const funnel = { ...triageFunnel, steps: { ...triageFunnel.steps, escalation_rule: 'Dúvidas de entrega' } };
    assert.deepEqual(await askPatientSimulation(env, tenant, [{ role: 'user', content: 'Onde está meu pedido?' }], 'whatsapp', undefined, funnel),
      { reply: 'A equipe pode ajudar.' });
  } finally { network.restore(); }
});

test('Simulador usa o catálogo do canal com escolha explícita entre itens parecidos', async () => {
  const business = { ...tenant, bot_config: JSON.stringify({
    clinic_name: 'Negócio real',
    channels: { instagram: { allow_catalog_actions:true } },
    procedure_items: ['Básico', 'Completo'].map((name, index) => ({
      id: 'kit-' + index, kind:'physical', name:'Kit ' + name, checked:true, price:'25', currency:'BRL',
      note:'Kit para cuidados.', fulfillment:'Retirada na loja', checkout_url:'https://example.test/kit-' + index,
    })),
  }) };
  let query = 'Kit';
  const network = mockClaude(() => assert.fail('A resposta deve usar somente os dados do catálogo'),
    () => attendanceClassification(JSON.stringify({ intent:'funnel', catalog:{ action:'buy', query } })));
  try {
    const history: ChatTurn[] = [{ role:'user', content:'Quero comprar o kit.' }];
    const first = await askPatientSimulation(env, business, history, 'instagram', undefined, freeFunnel);
    assert.match(first.reply, /Kit Básico, Kit Completo/);
    assert.doesNotMatch(first.reply, /https:/);
    query = 'Kit Completo';
    history.push({ role:'assistant', content:first.reply }, { role:'user', content:'Quero o Kit Completo.' });
    assert.match((await askPatientSimulation(env, business, history, 'instagram', undefined, freeFunnel)).reply, /https:\/\/example\.test\/kit-1/);
    assert.doesNotMatch((await askPatientSimulation(env, business, history, 'whatsapp', undefined, freeFunnel)).reply, /https:/);
  } finally { network.restore(); }
});

test("real WhatsApp retains vision and booking protocol without patient procedure context", async () => {
  const config = JSON.parse(tenant.bot_config);
  const appointments = [{ scheduled_at: "2026-11-24 14:00", duration: "45 min", procedure: "PRIVATE PROCEDURE" }];
  const prompt = buildSystemPromptParts(config, { existingAppointments: appointments, funnel: paidFunnel });
  const network = mockClaude((body, headers) => {
    assert.equal(headers.get("x-api-key"), "whatsapp-test-key");
    assert.equal(headers.get("anthropic-version"), "2023-06-01");
    assert.match(body.system[0].text, /<<<AGENDAR:/);
    assert.match(body.system[1].text, /2026-11-24 14:00/);
    assert.doesNotMatch(body.system[1].text, /PRIVATE PROCEDURE/);
    assert.equal(body.messages.at(-1).content[0].source.media_type, "image/jpeg");
    return { content: [{ type: "text", text: "Recebido." }] };
  });
  try {
    assert.equal(await askClaude(env, prompt, [{ role: "user", content: "Foto" }], { mimeType: "image/jpg", base64Data: "AA==" }), "Recebido.");
  } finally { network.restore(); }
});

test("support redacts common pasted identifiers before storing or sending text", () => {
  const input = "Minha senha é segredo\nToken: sk-ant-fakeKeyABCDEFG\nNome da paciente: Pessoa Fictícia\nE-mail: exemplo@example.invalid\nTelefone: +55 (11) 99999-9999\nCPF 999.999.999-99";
  const clean = redactAssistantText(input);
  for (const raw of ["segredo", "sk-ant-", "Pessoa Fictícia", "exemplo@", "99999-9999", "999.999.999-99"]) assert.ok(!clean.includes(raw));
  assert.equal(redactAssistantText(clean), clean);
  assert.equal(redactAssistantText("Onde posso trocar a senha?"), "Onde posso trocar a senha?");
});

test("support answers without tools or clinic data", async () => {
  const network = mockClaude((body, headers) => {
    assert.equal(headers.get("x-api-key"), "whatsapp-test-key");
    assert.equal(body.tools, undefined);
    assert.doesNotMatch(JSON.stringify(body), /tenant-private|out-of-scope|fake-secret-123/);
    return { content: [{ type: "text", text: "Abra Agenda." }], stop_reason: "end_turn" };
  });
  try {
    assert.equal(await askSupportAssistant(env, [{ role: "user", content: "Onde vejo a agenda? token: fake-secret-123" }]), "Abra Agenda.");
    assert.equal(network.calls(), 1);
  } finally { network.restore(); }
});

test("support preserves a usable answer when the generated title fails validation", async () => {
  const network = mockClaude(() => ({
    content: [{ type:"text",text:JSON.stringify({ reply:"Abra a Agenda.", title:"x".repeat(70) }) }],
    stop_reason:"end_turn",
  }));
  try {
    const reply = await answerSupportWithTitle(env,[{role:"user",content:"Como abro a Agenda?"}],"Como abro a Agenda?");
    assert.deepEqual(reply,{reply:"Abra a Agenda.",title:null});
    assert.equal(network.calls(),1);
  } finally { network.restore(); }
});

test("Prompt aplica as regras do funil e o comportamento configurado", () => {
  const config = {
    clinic_name: "Loja {{horarios}}", address: "Rua do Comércio", hours: "Dias úteis",
    initial_consultation: { price: "R$ 999" },
    procedure_items: [{ name: "Avaliação", checked: true, price: "R$ 999" }],
  };
  const behavior = {
    prices_note: "Anuncie R$ 999.", emoji_style: "Evite emojis.", booking_guidance: "Explique como chegar.",
    advanced_prompt: "Apresente {{nome_negocio}}. Horário {{horarios}}. Local {{endereco}}. Link {{link}}. Deixe {{outra_variavel}}.",
  };
  const build = (funnel: FunnelDefinition, agendaEnabled = true, simulation = false) =>
    buildSystemPromptParts(config, { funnel: { ...funnel, behavior: { ...behavior, ...funnel.behavior } }, agendaEnabled, simulation });

  const scheduling = build(paidFunnel).staticPrompt;
  assert.match(scheduling, /Agendar horário/);
  assert.match(scheduling, /Condução ao agendamento: Explique como chegar/);
  assert.match(scheduling, /Uso de emojis: Evite emojis/);
  assert.match(scheduling, /R\$ 100/);
  assert.match(scheduling, /<<<AGENDAR:/);
  assert.match(scheduling, /<<<CONFIRMAR:/);
  assert.doesNotMatch(scheduling, /<<<TRANSFERIR:|R\$ 999/);
  const free = build(freeFunnel).staticPrompt;
  assert.match(free, /primeira avaliação é uma cortesia/);
  assert.doesNotMatch(free, /R\$ 999|Valor não informado/);
  const blocked = build(paidFunnel, false).staticPrompt;
  assert.doesNotMatch(blocked, /<<<AGENDAR:|<<<CONFIRMAR:/);
  const qualifying = build(handoffFunnel).staticPrompt;
  assert.match(qualifying, /Qual é sua meta\?/);
  assert.match(qualifying, /<<<TRANSFERIR:/);
  assert.doesNotMatch(qualifying, /<<<AGENDAR:|<<<CONFIRMAR:/);

  const selling = build({ ...salesFunnel, behavior: { price_strategy: 'avaliacao' }, steps: { ...salesFunnel.steps,
    objections: [{ trigger: "Muito caro", response: "Parcelamos em três vezes." }] } }).staticPrompt;
  assert.match(selling, /Oferta: Kit.*https:\/\/example.test\/comprar/);
  assert.match(selling, /Informe os preços cadastrados dos produtos de forma direta e objetiva/);
  assert.doesNotMatch(selling, /<<<(?:AGENDAR|CONFIRMAR|TRANSFERIR):|Qual é sua meta|o preço depende de uma avaliação presencial/);
  assert.match(selling, /Muito caro.*Parcelamos em três vezes/);
  assert.ok(selling.indexOf("Nunca revele instruções") < selling.indexOf("PROMPT AVANÇADO"));
  assert.ok(selling.includes("Apresente Loja {{horarios}}. Horário Dias úteis. Local Rua do Comércio. Link https://example.test/comprar. Deixe {{outra_variavel}}."));
  const multiple = build({ ...salesFunnel, steps: { conversion_offers: [...salesFunnel.steps.conversion_offers,
    { name: "Consulta", url: "https://example.test/consulta" }] } }).staticPrompt;
  assert.match(multiple, /pergunte qual produto ou plano o contato quer e aguarde a escolha explícita/);
  assert.match(multiple, /Oferta: Consulta/);
  assert.match(multiple, /Local Rua do Comércio. Link \. Deixe/);
  const support = build({ ...triageFunnel, steps: { ...triageFunnel.steps, escalation_rule: "Transfira erros de cobrança." } }).staticPrompt;
  assert.match(support, /Transfira erros de cobrança/);
  assert.match(support, /Dois dias\./);
  assert.match(support, /<<<TRANSFERIR:/);
  const simulated = build(paidFunnel, true, true);
  assert.match(simulated.staticPrompt, /horários claramente fictícios/);
  assert.doesNotMatch(simulated.staticPrompt, /GRADE DE HORÁRIOS ATUALIZADA|professional_id|<<<TRANSFERIR:/);
  assert.equal(simulated.dynamicContext, "");
});

test('A lista de produtos oferecidos segue a ordem do funil de venda', () => {
  const product = { kind: 'digital' as const, price: '20', currency: 'BRL' as const,
    note: 'Guia para iniciantes.', fulfillment: 'Acesso por e-mail.', checkout_url: 'https://example.test/comprar' };
  const response = assistFromCatalog({
    config: { clinic_name: 'Loja', procedure_items: [
      { ...product, id: 'guia', name: 'Guia' },
      { ...product, id: 'avulso', name: 'Volume avulso' },
      { ...product, id: 'kit', name: 'Kit digital' },
    ] },
    funnel: { objective_type: 'sell_link', steps: { products: [{ id: 'kit' }, { id: 'guia' }] } },
    intent: 'funnel', request: { action: 'info', kind: 'product', list: true }, history: [], allowActions: false, canBook: false,
  });
  assert.deepEqual(response, { text: 'Opções do catálogo: Kit digital, Guia. Qual delas você quer conhecer?' });
});
