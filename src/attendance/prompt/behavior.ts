import type { resolveAttendance } from '../../rules/contract';
import { offers } from '../../account/business-profile-contract';
import type { BotConfig } from '../../shared/types';
import type { PromptContext } from './types';

type ResolvedAttendance = ReturnType<typeof resolveAttendance>;

function interpolatePrompt(prompt: string, variables: Record<string, string>) {
  return prompt.replace(
    /\{\{(nome_negocio|horarios|endereco|link)\}\}/g,
    (_match, key: string) => variables[key],
  );
}

export function buildBehaviorSection(
  cfg: BotConfig,
  context: PromptContext | undefined,
  attendance: ResolvedAttendance,
  channel: string,
  channelLabel: string,
  allFree: boolean,
  singleLink: string,
): string[] {
  const health = context?.modules?.health === true;
  const rule = context?.rule;
  const selling = rule?.objective_type === 'sell_link';
  const scheduling = rule?.objective_type === 'schedule_service';
  const agenda = attendance.canSchedule;
  const businessName = cfg.business_name || 'nosso negócio';

  const lines: string[] = ['', 'JEITO DE FALAR ESCOLHIDO PELO NEGÓCIO'];

  if (attendance.tone === 'sofisticado') {
    lines.push(
      '- Tom: sofisticado e caloroso, como a recepção de um lugar exclusivo. Vocabulário cuidadoso, sem gírias, mas sem ficar distante ou rebuscado.',
    );
  } else if (attendance.tone === 'tecnico') {
    lines.push(
      '- Tom: técnico e seguro, como um especialista que explica com clareza. Use o termo certo e, quando ele não for comum, explique em poucas palavras.',
    );
  } else if (attendance.tone === 'acolhedor') {
    lines.push(
      '- Tom: acolhedor e gentil, como alguém que cuida. Mostre empatia de verdade e chame a pessoa pelo primeiro nome quando souber (sem repetir em toda mensagem).',
    );
  } else {
    lines.push(
      '- Tom: acompanhe o estilo da pessoa (formal, descontraído, direto ou detalhista), sempre cordial e claro.',
    );
  }

  if (attendance.message_style) lines.push(`- Formato das mensagens: ${attendance.message_style}`);
  lines.push(
    `- Emojis: ${attendance.emoji_style || 'no máximo um por mensagem, e só quando combinar com o clima da conversa. Em assuntos sérios ou reclamações, nenhum.'}`,
  );

  const isSolo = cfg.team_structure === 'solo';
  const isOnlineOnly = offers(cfg, 'online_services') && !offers(cfg, 'in_person_services');
  const humanTarget = isSolo ? 'o responsável pelo atendimento' : 'a equipe';
  const humanOwner = isSolo ? 'do responsável' : 'da equipe';
  const evaluationLabel = isOnlineOnly ? 'avaliação' : 'avaliação presencial';

  if (agenda && attendance.send_secondary_contact_on_finish) {
    lines.push(
      `- Ao concluir o agendamento, compartilhe o contato secundário ${humanOwner}: ${channel === 'whatsapp' ? `WhatsApp ${humanOwner}` : `contato ${humanOwner}`}.`,
    );
  }

  lines.push(
    '',
    'QUANDO VOCÊ NÃO SOUBER A RESPOSTA (INFORMAÇÃO NÃO CADASTRADA)',
    '- Não invente nem chute. Antes de encaminhar, ajude com o que está cadastrado (base de conhecimento, catálogo e dados do negócio) e, se a pergunta for vaga, faça uma pergunta para entender o que a pessoa procura.',
    '- Uma informação que falta não é motivo para encaminhar na primeira mensagem. Encaminhe por falta de informação só quando a pessoa aceitar a oferta de falar com alguém, pedir para falar com uma pessoa ou insistir na mesma dúvida depois dessa oferta.',
  );
  if (attendance.unfilled_fallback === 'aguardar_especialista') {
    const hoursRef =
      cfg.team_structure === 'team'
        ? 'horários de atendimento cadastrados na agenda da equipe'
        : cfg.hours || 'horário de atendimento cadastrado';
    lines.push(
      `- Se mesmo assim não tiver a resposta, diga com naturalidade que não tem essa informação aqui e ofereça chamar ${isSolo ? 'o responsável' : 'alguém da equipe'}. Ao encaminhar, verifique o horário de atendimento ${humanOwner} (${hoursRef}):`,
      isSolo
        ? '- Se estiver dentro do horário de atendimento, peça para o cliente aguardar no mesmo chat porque o responsável vai esclarecer a dúvida e chame transferir_para_equipe.'
        : '- Se estiver dentro do horário comercial, peça para o cliente aguardar no mesmo chat porque um especialista vai esclarecer a dúvida e chame transferir_para_equipe.',
      isSolo
        ? '- Se estiver fora do horário de atendimento, explique ao cliente o horário informado, diga que o responsável retornará em breve, e chame transferir_para_equipe.'
        : '- Se estiver fora do horário comercial, explique ao cliente que o suporte especializado funciona durante o horário comercial informado, que uma pessoa da equipe entrará em contato em breve, e chame transferir_para_equipe.',
    );
  } else if (attendance.unfilled_fallback === 'contato_suporte') {
    lines.push(
      '- Se mesmo assim não tiver a resposta, ofereça o contato do suporte. Quando a pessoa aceitar, pedir uma pessoa ou insistir, chame transferir_para_equipe com support=true e um resumo curto da dúvida em reason. O servidor monta a orientação de suporte.',
    );
  } else if (attendance.unfilled_fallback === 'contato_secundario') {
    lines.push(
      `- Encaminhe dúvidas sem resposta cadastrada ao contato secundário ${humanOwner} (${isSolo ? 'do responsável' : 'da recepção'}).`,
    );
  } else if (agenda && health && attendance.unfilled_fallback === 'avaliacao_presencial') {
    lines.push(`- Oriente que ${humanTarget} esclareça dúvidas específicas na ${evaluationLabel}.`);
  } else {
    lines.push(
      `- Oriente a pessoa a falar com ${isSolo ? 'o responsável pelo atendimento' : 'a equipe humana'} quando uma informação não estiver cadastrada.`,
    );
  }

  if (allFree) {
    lines.push(
      '- Apresente o atendimento como cortesia. Omita valores e condições comerciais, inclusive se sugeridos pelos dados do negócio ou pelas instruções adicionais.',
    );
  } else {
    lines.push('', 'COMO FALAR DE PREÇO');
    if (selling) {
      lines.push(
        attendance.price_strategy === 'valor_produto'
          ? '- Sempre que informar o preço cadastrado, explique o valor do produto destacando benefícios ou características descritas no catálogo e relevantes para o contato. Não invente benefícios, descontos ou promessas.'
          : '- Informe os preços cadastrados dos produtos de forma direta e objetiva.',
      );
    } else if (attendance.price_strategy === 'nunca') {
      lines.push(
        `- NUNCA fale sobre preços ou valores no chat, mesmo que existam valores cadastrados. Direcione o cliente para a avaliação ou atendimento com ${humanTarget}.`,
      );
    } else if (
      attendance.price_strategy === 'direto' ||
      attendance.price_strategy === 'tabela_fixa'
    ) {
      lines.push('- Fale abertamente sobre os preços e valores cadastrados de forma direta.');
    } else if (attendance.price_strategy === 'a_partir_de') {
      lines.push(
        `- Informe apenas os valores de referência cadastrados e encaminhe orçamentos específicos ${isSolo ? 'ao responsável' : 'à equipe'}.`,
      );
    } else if (attendance.price_strategy === 'avaliacao') {
      lines.push(`- Explique que o preço depende de uma ${evaluationLabel}.`);
    } else if (scheduling) {
      lines.push(
        '- Informe os preços cadastrados para serviços pagos e apresente os serviços gratuitos como cortesia.',
      );
    } else if (agenda && health) {
      lines.push(`- Encaminhe a definição de orçamento exato para uma ${evaluationLabel}.`);
    } else {
      lines.push(
        `- Use os preços informados e encaminhe ${isSolo ? 'ao responsável' : 'à equipe'} quando os valores dependerem de cotação.`,
      );
    }
    if (attendance.prices_note && attendance.price_strategy !== 'nunca') {
      lines.push(`- Orientação para comunicar preços nesta regra: ${attendance.prices_note}`);
    }
  }

  if (agenda && attendance.booking_guidance) {
    lines.push(`- Condução ao agendamento: ${attendance.booking_guidance}`);
  }
  if (attendance.custom_instructions) {
    lines.push(`- Instruções adicionais desta regra: ${attendance.custom_instructions}`);
  }

  if (attendance.advanced_prompt) {
    lines.push(
      '',
      'PROMPT AVANÇADO DA REGRA',
      interpolatePrompt(attendance.advanced_prompt, {
        nome_negocio: businessName,
        horarios: cfg.hours || '',
        endereco: cfg.address || '',
        link: singleLink,
      }),
    );
  }

  if (allFree) {
    lines.push(
      'A oferta da regra é uma cortesia. As instruções de estilo e os dados compartilhados só se aplicam se forem compatíveis com a gratuidade.',
    );
  }

  return lines;
}
