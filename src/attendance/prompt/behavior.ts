import type { resolveAttendance } from '../../rules/contract';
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
  const businessName = cfg.clinic_name || 'nosso negócio';

  const lines: string[] = ['', `DIRETRIZES DE COMUNICAÇÃO NO ${channelLabel.toUpperCase()}`];

  if (attendance.tone === 'sofisticado') {
    lines.push(
      '- Tom de voz: Sofisticado, exclusivo e caloroso.',
      '- Use uma linguagem refinada mas extremamente acessível e amigável.',
    );
  } else if (attendance.tone === 'clinico') {
    lines.push('- Tom de voz: Técnico, seguro e objetivo, com clareza e empatia.');
  } else if (attendance.tone === 'acolhedor') {
    lines.push(
      '- Tom de voz: Acolhedor, gentil, caloroso e muito prestativo. Chame a pessoa pelo primeiro nome sempre que souber e seja empática.',
    );
  } else {
    lines.push(
      '- Tom de voz: Adaptativo ao estilo de comunicação do cliente (formal, descontraído, direto ou detalhista), mantendo cordialidade, clareza e naturalidade.',
    );
  }

  const defaultStyle = `Curto, direto ao ponto e natural, exatamente como uma excelente recepcionista digita no ${channelLabel}.`;
  lines.push(
    `- Formato de mensagem: ${attendance.message_style || defaultStyle}`,
    '- NUNCA use formatação pesada (sem negrito exagerado, sem hashtags, sem listas de texto quilométricas).',
    `- Uso de emojis: ${attendance.emoji_style || 'No máximo 1 ou 2 emojis elegantes por mensagem. Evite poluição visual.'}`,
    '- Faça no máximo uma pergunta por vez e aproveite as respostas já informadas pelo contato.',
  );

  const isSolo = cfg.team_structure === 'solo';
  const isOnlineOnly = cfg.service_mode === 'online';
  const humanTarget = isSolo ? 'o responsável pelo atendimento' : 'a equipe';
  const humanOwner = isSolo ? 'do responsável' : 'da equipe';
  const evaluationLabel = isOnlineOnly ? 'avaliação' : 'avaliação presencial';

  if (agenda && attendance.send_secondary_contact_on_finish) {
    lines.push(
      `- Ao concluir o agendamento, compartilhe o contato secundário ${humanOwner}: ${cfg.emergency_contact || (channel === 'whatsapp' ? `WhatsApp ${humanOwner}` : `contato ${humanOwner}`)}.`,
    );
  }

  lines.push('', 'CONDUTA PARA DÚVIDAS NÃO CADASTRADAS (CAMPOS EM BRANCO)');
  if (attendance.unfilled_fallback === 'aguardar_especialista') {
    const hoursRef =
      cfg.team_structure === 'team'
        ? 'horários de atendimento cadastrados na agenda da equipe'
        : cfg.hours || 'horário de atendimento cadastrado';
    lines.push(
      `- Caso não possa, não deva ou não consiga responder uma pergunta, verifique o horário de atendimento ${humanOwner} (${hoursRef}):`,
      isSolo
        ? '- Se estiver dentro do horário de atendimento, peça para o cliente aguardar no mesmo chat porque o responsável vai esclarecer a dúvida e chame transferir_para_equipe.'
        : '- Se estiver dentro do horário comercial, peça para o cliente aguardar no mesmo chat porque um especialista vai esclarecer a dúvida e chame transferir_para_equipe.',
      isSolo
        ? '- Se estiver fora do horário de atendimento, explique ao cliente o horário informado, diga que o responsável retornará em breve, e chame transferir_para_equipe.'
        : '- Se estiver fora do horário comercial, explique ao cliente que o suporte especializado funciona durante o horário comercial informado, que uma pessoa da equipe entrará em contato em breve, e chame transferir_para_equipe.',
    );
  } else if (attendance.unfilled_fallback === 'contato_suporte') {
    const rawPhone =
      attendance.handoff_phone?.replace(/\D+/g, '') ||
      cfg.emergency_contact?.replace(/\D+/g, '') ||
      '';
    const waPhone =
      rawPhone.startsWith('55') && rawPhone.length >= 12
        ? rawPhone
        : rawPhone
          ? `55${rawPhone}`
          : '';
    lines.push(
      waPhone
        ? `- Caso não possa, não deva ou não consiga responder uma pergunta, peça para o cliente entrar em contato com ${isSolo ? 'o responsável' : 'o suporte especializado'} enviando o link clicável https://wa.me/${waPhone}?text= seguido de um resumo curto da dúvida do cliente codificado para URL (URL-encoded), para que ele apenas envie a mensagem pronta.`
        : `- Caso não possa, não deva ou não consiga responder uma pergunta, peça para o cliente entrar em contato com ${isSolo ? 'o responsável' : 'o suporte especializado'} (${cfg.emergency_contact || `canal ${humanOwner}`}).`,
    );
  } else if (attendance.unfilled_fallback === 'contato_secundario') {
    lines.push(
      `- Encaminhe dúvidas sem resposta cadastrada ao contato secundário ${humanOwner} (${cfg.emergency_contact || (isSolo ? 'do responsável' : 'da recepção')}).`,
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
    lines.push('', 'CONDUTA SOBRE PREÇOS E ORÇAMENTOS');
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
