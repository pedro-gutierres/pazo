import { apiFetch } from './fetch';
// -------------------------------------------------------------------------
// 10. SINCRONIZAÇÃO E FORMATAÇÃO DE DATA E HORA (ESTILO WHATSAPP 24H BRASÍLIA)
// -------------------------------------------------------------------------
let serverClockDelta = 0;

export function syncServerTime(serverIsoString: string | null | undefined) {
  if (!serverIsoString) return;
  const srv = new Date(serverIsoString).getTime();
  if (!Number.isNaN(srv)) {
    serverClockDelta = srv - Date.now();
  }
}

export function getNowBrasilia() {
  return new Date(Date.now() + serverClockDelta);
}

export function parseIsoDate(isoString: string | number | Date | null | undefined) {
  if (!isoString) return null;
  let s = String(isoString).trim();
  if (!s) return null;
  if (s.includes(' ') && !s.includes('T')) s = s.replace(' ', 'T');
  if (!s.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function getBrasiliaDateParts(d: Date) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const ymd = formatter.format(d);
  const [year = d.getFullYear(), month = d.getMonth() + 1, day = d.getDate()] = ymd
    .split('-')
    .map(Number);
  return { key: ymd, dateObj: new Date(year, month - 1, day) };
}

export function getBrasiliaDateKey(d: Date) {
  return getBrasiliaDateParts(d).key;
}

export function capitalizeFirst(str: string | null | undefined) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function formatMessageTime(isoString: string | null | undefined) {
  const d = parseIsoDate(isoString);
  if (!d) return '';
  return d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatConversationItemTime(isoString: string | null | undefined) {
  const d = parseIsoDate(isoString);
  if (!d) return '';
  const now = getNowBrasilia();
  const bMsgDate = getBrasiliaDateParts(d);
  const bNowDate = getBrasiliaDateParts(now);

  const diffDays = Math.round((bNowDate.dateObj.getTime() - bMsgDate.dateObj.getTime()) / 86400000);

  if (diffDays <= 0) {
    return d.toLocaleTimeString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } else if (diffDays === 1) {
    return 'Ontem';
  } else if (diffDays > 1 && diffDays < 7) {
    const weekday = d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'short',
    });
    return capitalizeFirst(weekday.replace('.', ''));
  } else {
    return d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    });
  }
}

export function getWhatsAppDateDividerLabel(d: Date | null | undefined) {
  if (!d || Number.isNaN(d.getTime())) return '';
  const now = getNowBrasilia();
  const bMsgDate = getBrasiliaDateParts(d);
  const bNowDate = getBrasiliaDateParts(now);

  const diffDays = Math.round((bNowDate.dateObj.getTime() - bMsgDate.dateObj.getTime()) / 86400000);

  if (diffDays <= 0) {
    return 'Hoje';
  } else if (diffDays === 1) {
    return 'Ontem';
  } else if (diffDays > 1 && diffDays < 7) {
    const weekday = d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'long',
    });
    return capitalizeFirst(weekday);
  } else {
    return d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }
}

/** Sincroniza o relógio do painel com o servidor; as datas das mensagens usam essa diferença. */
export function startServerClockSync() {
  fetchServerTime();
}

export async function fetchServerTime() {
  try {
    const res = await apiFetch('/api/time');
    const data = await res.json();
    if (data.server_time) {
      syncServerTime(data.server_time);
    }
  } catch {
    // Fallback para relógio local com timezone America/Sao_Paulo
  }
}
