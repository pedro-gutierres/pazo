// Ajustes rápidos do Início: corpos das ações que já existem na Agenda e em Atendimento.

/** Dia seguinte a `day` (AAAA-MM-DD). */
export function nextDay(day: string) {
  const next = new Date(day + 'T12:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** Fechar o dia: bloqueio do dia inteiro para todo mundo que atende. */
export function closeDayBlock(day: string) {
  return { everyone: true, startsAt: `${day}T00:00`, endsAt: `${nextDay(day)}T00:00` };
}

/** Bloquear um horário de hoje (ou de outro dia) para todo mundo que atende. */
export function blockTimeBody(day: string, start: string, end: string) {
  return { everyone: true, startsAt: `${day}T${start}`, endsAt: `${day}T${end}` };
}
