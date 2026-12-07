import type { VerticalId } from '../../shared/vertical-contract';

export interface SimulationPersonaExample {
  personaLabel: string;
  message: string;
}

const NICHE_EXAMPLES: Record<string, SimulationPersonaExample> = {
  barbershop: {
    personaLabel: 'Cliente da barbearia',
    message: 'Oi! Tem horário pra cortar cabelo e fazer a barba amanhã à tarde?',
  },
  salon: {
    personaLabel: 'Cliente do salão',
    message: 'Oi, queria marcar escova e manicure pra sexta de manhã, quanto fica?',
  },
  health_clinic: {
    personaLabel: 'Agendamento de consulta',
    message: 'Olá, gostaria de agendar uma consulta. Quais horários vocês têm essa semana?',
  },
  aesthetics: {
    personaLabel: 'Cliente de estética',
    message: 'Oi! Quero saber os horários e valores de limpeza de pele.',
  },
  personal_trainer: {
    personaLabel: 'Aluno interessado',
    message: 'Oi, quero começar a treinar essa semana. Quais horários você tem disponíveis?',
  },
  real_estate: {
    personaLabel: 'Interessado em imóvel',
    message: 'Olá! Vi um apartamento de 2 quartos, ainda está disponível para visita?',
  },
  law_firm: {
    personaLabel: 'Cliente jurídico',
    message:
      'Boa tarde, preciso de orientação sobre um caso e quero saber como agendar uma conversa.',
  },
  accounting: {
    personaLabel: 'Empresário interessado',
    message: 'Oi, quero abrir um CNPJ e saber quanto fica a mensalidade da contabilidade.',
  },
  b2b_services: {
    personaLabel: 'Empresa interessada',
    message: 'Olá, quero entender como vocês trabalham e pedir uma proposta para nossa equipe.',
  },
  clothing_store: {
    personaLabel: 'Cliente da loja',
    message: 'Oi! Vocês têm camiseta básica tamanho M disponível? Fazem entrega?',
  },
  cosmetics_store: {
    personaLabel: 'Cliente de cosméticos',
    message: 'Oi, procuro um hidratante facial para pele oleosa. Qual vocês indicam?',
  },
  electronics_store: {
    personaLabel: 'Cliente de eletrônicos',
    message: 'Olá, vocês têm fone Bluetooth à pronta entrega? Qual o valor no Pix?',
  },
};

const VERTICAL_EXAMPLES: Record<VerticalId, SimulationPersonaExample> = {
  agenda: {
    personaLabel: 'Cliente buscando horário',
    message: 'Oi! Quais horários vocês têm disponíveis essa semana?',
  },
  consultive: {
    personaLabel: 'Cliente interessado',
    message: 'Olá! Quero saber mais sobre o trabalho de vocês e pedir uma proposta.',
  },
  store: {
    personaLabel: 'Cliente da loja',
    message: 'Oi! Quais produtos vocês têm disponíveis hoje? Como faço para comprar?',
  },
};

export function simulationClientExample(
  vertical?: string | null,
  nicheTemplate?: string | null,
): SimulationPersonaExample {
  if (nicheTemplate && Object.hasOwn(NICHE_EXAMPLES, nicheTemplate)) {
    return NICHE_EXAMPLES[nicheTemplate]!;
  }
  if (vertical === 'agenda' || vertical === 'consultive' || vertical === 'store') {
    return VERTICAL_EXAMPLES[vertical];
  }
  return VERTICAL_EXAMPLES.agenda;
}
