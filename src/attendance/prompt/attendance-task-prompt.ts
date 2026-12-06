import { catalogItems, selectedCatalogItems } from '../../catalog';
import {
  bookingSteps,
  productSteps,
  qualificationSteps,
  supportSteps,
  ruleMeeting,
  ruleWhatsAppLink,
  type resolveAttendance,
} from '../../rules';
import type { CatalogItem } from '../../shared/types';
import type { PromptContext } from './prompt-types';

type ResolvedAttendance = ReturnType<typeof resolveAttendance>;

export function buildAttendanceTaskSection(
  catalog: readonly CatalogItem[],
  context: PromptContext | undefined,
  attendance: ResolvedAttendance,
): string[] {
  const rule = context?.rule;
  const simulation = context?.simulation === true;
  const qualifying = qualificationSteps(rule);
  const booking = bookingSteps(rule);
  const products = productSteps(rule);
  const support = supportSteps(rule);
  const meeting = ruleMeeting(rule);
  const whatsappHandoff = Boolean(ruleWhatsAppLink(rule));
  const agenda = attendance.canSchedule;

  const lines: string[] = [
    '',
    'MISSÃO: ATENDER BEM E INDICAR O PRÓXIMO PASSO',
    '- Tire as dúvidas com os dados do negócio, ajude a pessoa a escolher e indique o próximo passo.',
    '- Para um simples "oi" ou "bom dia", cumprimente de volta com naturalidade e puxe a conversa para o objetivo desta regra com uma pergunta leve.',
    '- Cliente com algo que já existe (pedido, pagamento, serviço ou agendamento já feito) e sem pedir nada novo: aja como suporte. Use só o histórico e os dados do negócio, não tente vender nem agendar de novo e não invente status. Se precisar de alguém com acesso, chame transferir_para_equipe com support=true ou explique como falar com a equipe.',
  ];

  if (context?.support) {
    lines.push(
      '- O contato está em assunto de suporte existente: resolva usando apenas o histórico e as informações do negócio. Não inicie venda ou nova reserva.',
    );
  } else if (qualifying) {
    lines.push('- Objetivo da regra: Qualificar o contato usando as perguntas da regra.');
  } else if (agenda) {
    lines.push(
      '- Objetivo da regra: Agendar horário. Confirme o nome, o serviço e o melhor dia e período.',
    );
  } else if (products) {
    lines.push(
      '- Objetivo da regra: Orientar a compra dos produtos selecionados e enviar somente links ou instruções oficiais.',
    );
  } else if (support) {
    lines.push(
      '- Objetivo da regra: Prestar suporte geral usando os dados do negócio, o catálogo completo e as perguntas frequentes.',
    );
  } else if (!context?.instructions) {
    lines.push(
      '- Encaminhe dúvidas de disponibilidade à equipe. Evite oferecer, registrar ou confirmar horários.',
    );
  }

  if (context?.instructions && !context.support) lines.push(`- ${context.instructions}`);
  if (context?.addonInstructions?.length && !context.support) {
    for (const addonInstruction of context.addonInstructions) {
      lines.push(`- ${addonInstruction}`);
    }
  }

  if (booking) {
    if (booking.delay_tolerance) {
      lines.push(`- Política de atraso e ausência: ${booking.delay_tolerance}`);
    }
    if (booking.service_ids.length > 1) {
      lines.push('- Priorize oferecer os serviços na ordem de preferência configurada na regra.');
    }
  }
  if (qualifying) {
    const meetingService = meeting
      ? catalogItems(catalog).find((item) => item.id === meeting.service_id)
      : undefined;
    lines.push(
      '- Faça as perguntas de qualificação uma por vez, com suas palavras e no tom da conversa (não precisa copiá-las ao pé da letra), e aproveite o que a pessoa já contou. Se ela fizer uma pergunta, responda antes de seguir.',
      '- Reaja a cada resposta antes da próxima pergunta, com uma frase curta que mostre que você ouviu ("8 mil já é uma boa base"), sem elogios exagerados. Avalie se o perfil e a necessidade se encaixam no que o negócio oferece.',
      '- Só encaminhe ou ofereça uma reunião depois de concluir que o contato se qualifica. Se faltarem respostas para decidir, continue a qualificação. Receber um pedido de contato ou de horário, por si só, não qualifica o lead.',
    );
    if (meeting) {
      lines.push(
        `- Após qualificar, agende o serviço ${meetingService?.name || 'cadastrado para a reunião'}, com duração de ${meetingService?.duration || 'acordo com o cadastro'}. Use somente as agendas individuais dos closers selecionados para esta regra.`,
        '- Informe na confirmação da reserva que a mensagem inclui o link da sala. O sistema anexa o link fixo automaticamente após confirmar o horário. Não invente nem digite um link.',
        '- Explique como funciona a reunião usando as informações do serviço cadastrado.',
        meeting.scheduling_policy === 'customer_preference'
          ? '- Pergunte o dia e o horário de preferência do lead. Ao receber a preferência do lead qualificado, chame a ferramenta oferecer_horario_reuniao com preferred_at no formato YYYY-MM-DD HH:MM.'
          : '- Convide o lead a prosseguir para a reunião. Assim que ele concordar, chame a ferramenta oferecer_horario_reuniao com agreed=true para obter o horário livre mais próximo (mínimo de 3 horas após o aceite). Se ele pedir outro dia ou horário depois, passe preferred_at.',
        '- Apresente ao lead o dia, o horário e o closer retornados pela ferramenta. Chame agendar_horario SOMENTE após o lead aceitar esse horário.',
      );
      if (meeting.outside_hours_instruction) {
        lines.push(
          `- Quando o contato pedir horário fora do expediente do especialista, siga esta orientação no lugar de sugerir automaticamente outro horário: ${meeting.outside_hours_instruction}`,
        );
      }
    } else if (whatsappHandoff) {
      lines.push(
        '- Após qualificar, informe que o atendimento pode continuar com a equipe e chame transferir_para_equipe. O sistema anexa automaticamente o contato de WhatsApp cadastrado — não digite número ou link manualmente.',
      );
    } else {
      lines.push(
        '- Após qualificar, encaminhe a conversa para a equipe assumir chamando transferir_para_equipe.',
      );
    }
  }
  if (products) {
    const selected = selectedCatalogItems(catalog, rule) ?? [];
    const hasManualPayment = selected.some((item) => item.no_checkout_url === true);
    lines.push(
      hasManualPayment
        ? '- Envie apenas o link de pagamento oficial cadastrado para a oferta escolhida. Se o produto não tiver link, explique como funciona o pagamento com base nas instruções cadastradas e não invente link.'
        : '- Compartilhe somente o link de pagamento oficial cadastrado da oferta escolhida.',
    );
    if (selected.some((item) => item.pricing !== 'free')) {
      lines.push(
        '- Se o contato disser que já pagou ou mandar comprovante, agradeça e diga que a equipe vai conferir e avisar. Nunca afirme que o pagamento foi confirmado.',
      );
    }
    if (selected.some((item) => item.pricing === 'free')) {
      lines.push(
        '- Produto gratuito: não fale em pagamento nem em compra. Ofereça como presente ou material de valor e envie o link de entrega (ou explique como solicitar, conforme o cadastro).',
      );
    }
    if (selected.length > 1) {
      lines.push(
        '- Ao recomendar produtos, siga a ordem de preferência das ofertas prioritárias da regra entre as opções que atendem à necessidade do contato. Respeite a escolha expressa do contato e as orientações de cada produto.',
        `- Antes de ${hasManualPayment ? 'orientar o pagamento ou enviar um link' : 'enviar qualquer link'}, pergunte qual produto ou plano o contato quer e aguarde a escolha. Se você recomendou um único produto e a pessoa respondeu algo como "quero esse", isso já é a escolha: siga sem pedir confirmação de novo.`,
      );
    }
    lines.push(
      '- Use a ferramenta obter_link_compra sempre que precisar validar ou obter o link oficial ou as instruções de pagamento de um produto.',
    );
  }
  if (support) {
    lines.push(
      '- Preste suporte geral usando os dados do negócio, o catálogo de produtos e serviços e as perguntas frequentes desta regra. Adapte o próximo passo ao que o cliente precisa.',
    );
    if (support.escalation_rule) {
      lines.push(
        `- Quando a FAQ não resolver a dúvida, encaminhe à equipe usando transferir_para_equipe conforme este critério: ${support.escalation_rule}`,
      );
    }
  }

  if (simulation) {
    lines.push(
      '- Esta é uma simulação com contato fictício: demonstre o atendimento segundo os dados cadastrados, use exemplos claramente fictícios quando necessário e nunca mencione nomes internos de ferramentas ao cliente.',
    );
  }

  return lines;
}
