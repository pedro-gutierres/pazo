// Ocupado de agendas de fora: a porta que `src/app/` entrega às ferramentas da IA quando o
// negócio tem agenda ligada (hoje, o Google Agenda). Quem consulta horários não sabe qual
// serviço é: pede para atualizar o ocupado dos dias e depois lê a agenda normalmente.

export interface CalendarBusyRefresh {
  /** Primeiro e último dia (`AAAA-MM-DD`, relógio do negócio); no máximo 15 dias. */
  from: string;
  to: string;
  /** `true` ignora o que foi lido há pouco (antes de gravar um agendamento). */
  live: boolean;
}

export interface CalendarBusyPort {
  /** Nunca falha: se a agenda de fora não responder, fica valendo o que o Pazo já sabe. */
  refresh(input: CalendarBusyRefresh): Promise<void>;
}
