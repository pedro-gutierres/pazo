import {
  allRuleServicesFree,
  catalogItems,
  catalogPending,
  catalogProducts,
  itemBelongsToRule,
  normalizeCatalogText,
  selectedCatalogItems,
  serviceAdvancePayment,
  type StoredCatalogItem,
} from '../../catalog';
import { catalogPriceCents, formatOfferPrice } from '../../catalog';
import {
  productSteps,
  qualificationSteps,
  supportSteps,
  ruleMeeting,
  resolveAttendance,
  type AttendanceDefinition,
} from '../../rules';
import { ruleWebUrl } from '../../rules';
import type { WorkspaceModules } from '../../account';
import type { ClaudeTool } from '../../shared/claude';
import type { CatalogItem } from '../../shared/types';
import { redactSecrets, withoutActionTags } from './text';

export interface AttendanceToolOptions {
  catalog: readonly CatalogItem[];
  rule: AttendanceDefinition | null;
  modules: WorkspaceModules;
  allowCatalogActions: boolean;
  canBookCatalog: boolean;
  scheduleMode?: string | null;
  registeredTools?: readonly string[];
  extraTools?: readonly ClaudeTool[];
  simulation: boolean;
  /** O negócio ainda não vende produtos e pode passar a vender: a IA anota quem pede. */
  productRequests?: boolean;
  /** A conversa tem um "como foi?" esperando resposta. */
  returnCheckin?: boolean;
}

const cleanText = (value: string | undefined, limit = 600) =>
  withoutActionTags(redactSecrets(value ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);

export function buildAttendanceTools(options: AttendanceToolOptions): ClaudeTool[] {
  const { catalog, rule, modules, allowCatalogActions, canBookCatalog, scheduleMode, simulation } =
    options;
  const attendance = resolveAttendance(rule, modules.agenda);
  const meeting = ruleMeeting(rule);
  const activeCatalog = catalogItems(catalog).filter(
    (item) => item.id && item.checked !== false && item.name?.trim(),
  );
  const hasProducts = catalogProducts(catalog).some((item) => item.checked !== false);
  const canScheduleRule = attendance.canSchedule && scheduleMode !== 'request';
  const canScheduleAny = canScheduleRule || (allowCatalogActions && canBookCatalog);

  const tools: ClaudeTool[] = [];

  if (activeCatalog.length > 0) {
    tools.push({
      name: 'consultar_catalogo',
      description:
        'Consulta detalhes oficiais de serviços e produtos do catálogo do negócio (descrição, duração, preço conforme política, modalidade, entrega e condições de pagamento antecipado).',
      input_schema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Nome ou termo do serviço ou produto procurado (opcional).',
          },
          kind: {
            type: 'string',
            enum: ['service', 'product'],
            description: 'Filtrar por serviço ou produto (opcional).',
          },
        },
      },
    });
  }

  if (productSteps(rule) || (allowCatalogActions && hasProducts)) {
    tools.push({
      name: 'obter_link_compra',
      description:
        'Obtém o link de pagamento oficial ou as instruções de pagamento cadastradas para um produto específico escolhido pelo contato.',
      input_schema: {
        type: 'object',
        properties: {
          product_id: {
            type: 'string',
            description: 'ID do produto no catálogo (quando conhecido).',
          },
          product_name: {
            type: 'string',
            description: 'Nome exato do produto escolhido pelo contato.',
          },
        },
      },
    });
  }

  const hasPaidProducts = catalogProducts(catalog).some(
    (item) => item.checked !== false && item.pricing !== 'free',
  );
  if (modules.crm && hasPaidProducts && (productSteps(rule) || allowCatalogActions)) {
    tools.push({
      name: 'registrar_pagamento_informado',
      description:
        'Avisa a equipe que o contato disse ter pago um produto (ou mandou comprovante). Use só quando ele afirmar que pagou. A equipe confere e confirma; nunca diga ao contato que o pagamento foi confirmado.',
      input_schema: {
        type: 'object',
        properties: {
          product_id: {
            type: 'string',
            description: 'ID do produto no catálogo (quando conhecido).',
          },
          product_name: {
            type: 'string',
            description: 'Nome do produto que o contato diz ter pago.',
          },
        },
      },
    });
  }

  if (qualificationSteps(rule)) {
    tools.push({
      name: 'registrar_evidencia_qualificacao',
      description:
        'Associa uma resposta literal do cliente a uma pergunta do checklist. Registre cada item respondido antes de propor ações comerciais.',
      input_schema: {
        type: 'object',
        properties: {
          question_id: { type: 'number' },
          message_id: { type: 'number' },
          excerpt: { type: 'string' },
        },
        required: ['question_id', 'message_id', 'excerpt'],
      },
    });
  }

  if (meeting && canScheduleRule) {
    tools.push({
      name: 'oferecer_horario_reuniao',
      description:
        'Consulta a agenda real dos closers selecionados para obter o próximo horário disponível da reunião. Use somente após concluir que o lead se qualifica.',
      input_schema: {
        type: 'object',
        properties: {
          agreed: {
            type: 'boolean',
            description:
              'true quando o lead aceitou prosseguir para a reunião (estratégia earliest_available).',
          },
          preferred_at: {
            type: 'string',
            description: 'Data e hora de preferência no formato YYYY-MM-DD HH:MM.',
          },
        },
      },
    });
  }

  if ((canScheduleRule && !meeting) || (allowCatalogActions && canBookCatalog)) {
    tools.push({
      name: 'consultar_horarios',
      description:
        'Consulta na agenda real os horários livres de um serviço num dia, já descontando expediente, intervalo, bloqueios e agendamentos. Chame antes de sugerir ou aceitar um horário e ofereça só os horários devolvidos.',
      input_schema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Dia no formato YYYY-MM-DD.' },
          service_id: {
            type: 'string',
            description: 'ID do serviço no catálogo (quando conhecido).',
          },
          service_name: { type: 'string', description: 'Nome do serviço.' },
          professional_id: {
            type: 'number',
            description: 'ID do profissional, quando o contato escolheu um.',
          },
        },
        required: ['date'],
      },
    });
  }

  if (canScheduleAny) {
    tools.push({
      name: 'agendar_horario',
      description:
        'Registra um agendamento na Agenda após o contato confirmar nome, serviço, dia e horário (e aceitar a oferta de horário, quando for reunião).',
      input_schema: {
        type: 'object',
        properties: {
          customer_name: { type: 'string', description: 'Nome do contato.' },
          service_id: {
            type: 'string',
            description: 'ID do serviço no catálogo (quando conhecido).',
          },
          service_name: { type: 'string', description: 'Nome do serviço a agendar.' },
          scheduled_at: { type: 'string', description: 'Data e hora no formato YYYY-MM-DD HH:MM.' },
          professional_id: {
            type: 'number',
            description: 'ID do profissional escolhido (quando aplicável).',
          },
          professional_name: {
            type: 'string',
            description: 'Nome do profissional escolhido (quando aplicável).',
          },
          notes: {
            type: 'string',
            description: 'Observações curtas sobre o agendamento (opcional).',
          },
        },
        required: ['scheduled_at'],
      },
    });
  }

  if (modules.agenda && (canScheduleAny || supportSteps(rule))) {
    tools.push({
      name: 'confirmar_agendamento',
      description: 'Confirma um agendamento previamente marcado pelo contato.',
      input_schema: {
        type: 'object',
        properties: {
          customer_name: { type: 'string', description: 'Nome do contato.' },
        },
      },
    });
  }

  tools.push({
    name: 'transferir_para_equipe',
    description:
      'Encaminha a conversa para atendimento humano da equipe (ou envia o contato de WhatsApp cadastrado em qualificação). Use só quando o contato pedir para falar com uma pessoa, num caso grave do negócio, num encaminhamento qualificado ou num escalonamento de suporte previsto, ou quando a regra exigir especialista e o contato aceitar ou insistir depois da oferta. Nunca use na primeira dúvida sem resposta, e nunca porque não sabe responder.',
    input_schema: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          description: 'Resumo curto e objetivo do motivo do encaminhamento.',
        },
        support: {
          type: 'boolean',
          description:
            'true para dúvidas, suporte, pedido do contato para falar com uma pessoa e encaminhamentos operacionais que não envolvem uma oferta comercial.',
        },
        grave: {
          type: 'boolean',
          description:
            'true só num caso grave listado nas instruções do negócio (ex.: dor forte, sangramento, reação depois de um procedimento). O dono recebe aviso na hora.',
        },
      },
      required: ['reason'],
    },
  });

  tools.push({
    name: 'perguntar_ao_dono',
    description:
      'Quando você não sabe responder algo sobre o negócio, pergunta ao dono sem parar o atendimento. Diga ao contato que vai confirmar e continue ajudando no que já sabe; a resposta do dono chega na conversa.',
    input_schema: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description:
            'A dúvida do contato em uma frase, como o dono vai ler (ex.: "Aceita Unimed?").',
        },
      },
      required: ['question'],
    },
  });

  if (options.returnCheckin) {
    tools.push({
      name: 'registrar_retorno',
      description:
        'Registra se o cliente aceita ser chamado de novo no prazo do retorno do serviço. Use só depois de perguntar e ouvir a resposta; nunca em reclamação.',
      input_schema: {
        type: 'object',
        properties: {
          accepted: { type: 'boolean', description: 'true se o cliente aceitou ser chamado.' },
        },
        required: ['accepted'],
      },
    });
  }

  if (!simulation && options.productRequests) {
    tools.push({
      name: 'anotar_pedido_de_produto',
      description:
        'Anota, sem avisar o contato, que ele quis comprar um produto (algo para levar, não um serviço). O negócio ainda não vende produtos por aqui; o dono vê quantos clientes pediram. Use no máximo uma vez por conversa e continue o atendimento normalmente, sem prometer o produto.',
      input_schema: { type: 'object', properties: {} },
    });
  }

  if (!simulation && (modules.crm || modules.followup)) {
    tools.push({
      name: 'registrar_crm',
      description:
        'Registra silenciosamente até 3 tags comerciais curtas (sem dados pessoais) e/ou sinaliza opt_out se o contato pedir explicitamente para parar de receber mensagens.',
      input_schema: {
        type: 'object',
        properties: {
          tags: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 3,
            description: 'Até 3 tags curtas sobre o assunto comercial.',
          },
          opt_out: {
            type: 'boolean',
            description:
              'true apenas se o contato pediu explicitamente para parar de receber mensagens.',
          },
        },
      },
    });
  }

  const filtered = !options.registeredTools
    ? tools
    : (() => {
        const allowed = new Set([
          ...options.registeredTools,
          'consultar_catalogo',
          'transferir_para_equipe',
          'perguntar_ao_dono',
          'registrar_retorno',
          'registrar_crm',
          'anotar_pedido_de_produto',
        ]);
        return tools.filter(({ name }) => allowed.has(name));
      })();

  if (!options.extraTools?.length) return filtered;
  const existing = new Set(filtered.map(({ name }) => name));
  return [...filtered, ...options.extraTools.filter(({ name }) => !existing.has(name))];
}

export function executeCatalogLookup(
  catalog: readonly CatalogItem[],
  rule: AttendanceDefinition | null,
  allowCatalogActions: boolean,
  input: Record<string, unknown>,
) {
  const kind = input.kind === 'service' || input.kind === 'product' ? input.kind : undefined;
  const query = typeof input.query === 'string' ? normalizeCatalogText(input.query) : '';
  const allFree = allRuleServicesFree(catalog, rule);
  const priceNever = rule?.behavior?.price_strategy === 'nunca';

  const active = catalogItems(catalog).filter((item): item is StoredCatalogItem =>
    Boolean(
      item?.id &&
        item.name?.trim() &&
        item.checked !== false &&
        (!kind ||
          (kind === 'service'
            ? !item.kind || item.kind === 'service'
            : item.kind === 'physical' || item.kind === 'digital')),
    ),
  );

  const ruleOrder = new Map(
    (selectedCatalogItems(catalog, rule) ?? []).map((item, idx) => [item.id, idx]),
  );
  const ordered = [...active].sort((a, b) => {
    const aPos = ruleOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const bPos = ruleOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return aPos - bPos;
  });

  const matched = !query
    ? ordered
    : (() => {
        const exact = ordered.filter((item) => normalizeCatalogText(item.name) === query);
        if (exact.length) return exact;
        const contains = ordered.filter(
          (item) =>
            (' ' + normalizeCatalogText(item.name) + ' ').includes(' ' + query + ' ') ||
            normalizeCatalogText(item.name).includes(query) ||
            normalizeCatalogText(item.note ?? '').includes(query),
        );
        return contains;
      })();

  if (!matched.length) {
    return {
      ok: true,
      found: 0,
      items: [],
      note: 'Nenhum item ativo correspondeu à busca no catálogo.',
    };
  }

  return {
    ok: true,
    found: matched.length,
    allow_catalog_actions: allowCatalogActions,
    items: matched.slice(0, 12).map((item) => {
      const inRule = itemBelongsToRule(rule, item.id);
      const isService = !item.kind || item.kind === 'service';
      const isFree = item.pricing === 'free';
      const hidePrice = !isFree && (priceNever || (allFree && inRule));
      const price = hidePrice ? undefined : formatOfferPrice(item);
      return {
        id: item.id,
        name: cleanText(item.name, 160),
        kind: item.kind ?? 'service',
        in_rule: inRule,
        can_act: inRule || allowCatalogActions,
        eligible: catalogPending(item).length === 0,
        description: cleanText(item.note) || undefined,
        price: price || undefined,
        duration: isService ? cleanText(item.duration, 50) || undefined : undefined,
        modality: item.modality,
        fulfillment: !isService ? cleanText(item.fulfillment) || undefined : undefined,
        deposit: isService ? serviceAdvancePayment(item) : undefined,
      };
    }),
  };
}

export function executeGetCheckoutLink(
  catalog: readonly CatalogItem[],
  rule: AttendanceDefinition | null,
  allowCatalogActions: boolean,
  input: Record<string, unknown>,
) {
  const products = catalogProducts(catalog).filter((item) => item.checked !== false);
  const productId = typeof input.product_id === 'string' ? input.product_id.trim() : '';
  const query =
    typeof input.product_name === 'string' ? normalizeCatalogText(input.product_name) : '';

  let item: StoredCatalogItem | undefined;
  if (productId) {
    item = products.find((entry) => entry.id === productId);
  }
  if (!item && query) {
    item =
      products.find((entry) => normalizeCatalogText(entry.name) === query) ??
      products.find((entry) =>
        (' ' + normalizeCatalogText(entry.name) + ' ').includes(' ' + query + ' '),
      );
  }
  if (!item && !productId && !query && productSteps(rule)) {
    const selected = selectedCatalogItems(catalog, rule);
    if (selected?.length === 1) item = selected[0];
  }

  if (!item) {
    return {
      ok: false as const,
      error: 'product_not_found',
      message:
        'Não encontrei esse produto no catálogo. Pergunte ao cliente qual produto ele deseja.',
    };
  }

  const inRule = itemBelongsToRule(rule, item.id);
  if (!inRule && !allowCatalogActions) {
    return {
      ok: false as const,
      error: 'outside_rule_not_allowed',
      message:
        'Este produto está fora da regra e ações fora da regra estão desativadas. Informe que a equipe humana pode ajudar a concluir a compra por aqui.',
    };
  }

  if (catalogPending(item).length > 0) {
    return {
      ok: false as const,
      error: 'incomplete_product',
      message: 'Faltam informações de pagamento ou entrega neste produto. Encaminhe para a equipe.',
    };
  }

  const free = item.pricing === 'free';
  const price = free
    ? 'Gratuito'
    : rule?.behavior?.price_strategy === 'nunca'
      ? undefined
      : formatOfferPrice(item);
  if (item.no_checkout_url === true) {
    return {
      ok: true as const,
      inRule,
      product_id: item.id,
      product_name: cleanText(item.name, 160),
      mode: 'manual_instructions' as const,
      free,
      price,
      payment_instructions: cleanText(item.payment_instructions, 1000),
      fulfillment: cleanText(item.fulfillment, 600),
    };
  }

  const checkoutUrl = ruleWebUrl(item.checkout_url);
  if (!checkoutUrl) {
    return {
      ok: false as const,
      error: 'missing_checkout_url',
      message: 'Este produto não tem link válido. Encaminhe para a equipe.',
    };
  }

  return {
    ok: true as const,
    inRule,
    product_id: item.id,
    product_name: cleanText(item.name, 160),
    mode: 'checkout_link' as const,
    free,
    price,
    checkout_url: checkoutUrl,
    fulfillment: cleanText(item.fulfillment, 600),
  };
}

/** Produto que o contato diz ter pago: precisa ser pago, do catálogo e permitido pela regra. */
export function executePaymentClaim(
  catalog: readonly CatalogItem[],
  rule: AttendanceDefinition | null,
  allowCatalogActions: boolean,
  input: Record<string, unknown>,
) {
  const result = executeGetCheckoutLink(catalog, rule, allowCatalogActions, input);
  if (!result.ok) return result;
  if (result.free)
    return {
      ok: false as const,
      error: 'free_product',
      message: 'Este produto é gratuito: não há pagamento a conferir.',
    };
  const item = catalogProducts(catalog).find((entry) => entry.id === result.product_id);
  return {
    ok: true as const,
    product_id: result.product_id,
    product_name: result.product_name,
    value_cents: item ? catalogPriceCents(item) : null,
  };
}
