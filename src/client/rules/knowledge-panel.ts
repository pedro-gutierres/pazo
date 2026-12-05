import type { RuleBehavior } from '../../rules/contract';
import { channelNames } from '../../shared/dashboard-navigation';
import { existing, objective } from '../rules-page';
import { readBehavior } from './behavior-form';
import { catalogOrder, getConfigKnowledgeSnapshot } from './config-fields';
import { setKnowledgeState } from './editor-view';
import type { KnowledgeChannel, KnowledgeFact, KnowledgeOffers } from './rule-knowledge-panel';

const toneLabels: Record<string, string> = {
  acolhedor: 'Acolhedor e gentil',
  sofisticado: 'Sofisticado e caloroso',
  tecnico: 'Técnico e objetivo',
};

const priceStrategyLabels: Record<string, string> = {
  direto: 'Fala sobre preços de forma direta',
  nunca: 'Não fala sobre preços',
  avaliacao: 'Diz que o preço depende de avaliação presencial',
  a_partir_de: 'Informa o preço a partir de um valor',
  tabela_fixa: 'Informa o preço pela tabela fixa',
  valor_produto: 'Informa o preço e reforça o valor do produto',
};

const defaultFallbackLabel = 'Pede para o cliente aguardar um especialista no mesmo chat';
const fallbackLabels: Record<string, string> = {
  aguardar_especialista: defaultFallbackLabel,
  contato_suporte: 'Pede para o cliente entrar em contato com o suporte especializado',
};

const schedulingPolicyLabels: Record<string, string> = {
  customer_preference: 'Pergunta o dia e o horário de preferência antes de sugerir',
  earliest_available: 'Oferece o horário livre mais próximo',
};

function offerContent(): KnowledgeOffers {
  const snapshot = getConfigKnowledgeSnapshot();
  if (objective === 'support_triage')
    return {
      kind: 'note',
      text: 'Sem ofertas fixas: a IA usa o catálogo completo do negócio e as perguntas frequentes desta regra para responder.',
    };
  if (objective === 'qualify_handoff') {
    if (snapshot.mode === 'local_agenda_with_room_link') {
      const [name, duration] = snapshot.selectedServiceText.split(' · ');
      return {
        kind: 'fact',
        fact: {
          label: 'Reunião',
          value:
            (name || 'Serviço ainda não selecionado') + (duration ? ` (${duration.trim()})` : ''),
        },
      };
    }
    if (snapshot.mode === 'chat') {
      return {
        kind: 'fact',
        fact: {
          label: 'Encaminhamento',
          value: snapshot.whatsappPhone
            ? `envia o contato de WhatsApp ${snapshot.whatsappPhone} para o contato continuar o atendimento.`
            : 'continua o atendimento neste mesmo chat com você ou sua equipe.',
        },
      };
    }
    return {
      kind: 'note',
      text: 'Escolha como encaminhar ou agendar para a IA saber qual é o próximo passo.',
    };
  }
  const ids = catalogOrder();
  if (!ids.length)
    return {
      kind: 'note',
      text: 'Nenhuma oferta selecionada ainda. Selecione ao menos um item do catálogo na aba Configuração.',
    };
  return {
    kind: 'ranked',
    items: ids.map((id) => {
      const choice = snapshot.choiceById.get(id);
      const guidance = objective === 'sell_link' ? snapshot.guidanceFor(id) : '';
      const free =
        objective === 'schedule_service' && Boolean(choice?.details.includes('Gratuito'));
      return {
        name: choice?.name ?? id,
        note: free ? 'Gratuito' : undefined,
        guidance: guidance || undefined,
      };
    }),
  };
}

function behaviorContent(behavior: RuleBehavior): KnowledgeFact[] {
  const snapshot = getConfigKnowledgeSnapshot();
  const items: KnowledgeFact[] = [
    {
      label: 'Tom de voz',
      value: behavior.tone ? (toneLabels[behavior.tone] ?? behavior.tone) : 'Adaptativo ao cliente',
    },
  ];
  if (behavior.price_strategy)
    items.push({
      label: 'Como fala de preços',
      value: priceStrategyLabels[behavior.price_strategy] ?? behavior.price_strategy,
    });
  items.push({
    label: 'Tempo de espera para responder',
    value:
      behavior.response_delay_seconds === undefined || behavior.response_delay_seconds === null
        ? 'Automático, conforme o tamanho da mensagem'
        : behavior.response_delay_seconds + ' segundos',
  });
  items.push({
    label: 'Quando não sabe responder',
    value: behavior.unfilled_fallback
      ? (fallbackLabels[behavior.unfilled_fallback] ?? behavior.unfilled_fallback)
      : defaultFallbackLabel,
  });
  if (behavior.voice_replies) items.push({ label: 'Respostas em áudio', value: 'Ativadas' });
  if (existing?.objective_type === 'schedule_service' && existing.steps.delay_tolerance)
    items.push({ label: 'Tolerância de atraso', value: existing.steps.delay_tolerance });
  if (objective === 'qualify_handoff' && snapshot.mode === 'local_agenda_with_room_link') {
    const policy = snapshot.schedulingPolicy;
    items.push({
      label: 'Como marca a reunião',
      value:
        policy && schedulingPolicyLabels[policy]
          ? schedulingPolicyLabels[policy]
          : 'Ainda não definido',
    });
  }
  if (objective === 'support_triage' && snapshot.escalationRule) {
    items.push({ label: 'Encaminhar quando', value: snapshot.escalationRule });
  }
  return items;
}

function channelContent(): KnowledgeChannel[] {
  return (existing?.channels ?? []).map(({ channel, allow_catalog_actions }) => ({
    channel,
    name: channelNames[channel],
    allowed: allow_catalog_actions,
  }));
}

export function refreshKnowledgePanel() {
  if (!objective) {
    setKnowledgeState(null);
    return;
  }
  let behavior: RuleBehavior = {};
  try {
    behavior = readBehavior();
  } catch {
    behavior = existing?.behavior ?? {};
  }
  setKnowledgeState({
    offers: offerContent(),
    behavior: behaviorContent(behavior),
    channels: channelContent(),
  });
}
