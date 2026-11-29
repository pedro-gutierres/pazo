// -------------------------------------------------------------------------
// 10. SINCRONIZAÇÃO E FORMATAÇÃO DE DATA E HORA (ESTILO WHATSAPP 24H BRASÍLIA)
// -------------------------------------------------------------------------
let serverClockDelta = 0;
let liveClockInterval = null;

export function syncServerTime(serverIsoString) {
  if (!serverIsoString) return;
  const srv = new Date(serverIsoString).getTime();
  if (!isNaN(srv)) {
    serverClockDelta = srv - Date.now();
    updateLiveBrasiliaClock();
  }
}

export function getNowBrasilia() {
  return new Date(Date.now() + serverClockDelta);
}

export function parseIsoDate(isoString) {
  if (!isoString) return null;
  let s = String(isoString).trim();
  if (!s) return null;
  if (s.includes(' ') && !s.includes('T')) s = s.replace(' ', 'T');
  if (!s.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export function getBrasiliaDateParts(d) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const ymd = formatter.format(d);
  const [year, month, day] = ymd.split('-').map(Number);
  return { key: ymd, dateObj: new Date(year, month - 1, day) };
}

export function getBrasiliaDateKey(d) {
  return getBrasiliaDateParts(d).key;
}

export function capitalizeFirst(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function formatMessageTime(isoString) {
  const d = parseIsoDate(isoString);
  if (!d) return '';
  return d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatConversationItemTime(isoString) {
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

export function getWhatsAppDateDividerLabel(d) {
  if (!d || isNaN(d.getTime())) return '';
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

export function updateLiveBrasiliaClock() {
  const now = getNowBrasilia();

  const timeStr = now.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const shortTimeStr = now.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const weekday = now
    .toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'short',
    })
    .replace('.', '');
  const dayMonth = now.toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  });
  const fullDateStr = `${capitalizeFirst(weekday)}, ${dayMonth}`;

  const elClock = document.getElementById('liveBrasiliaClock');
  if (elClock) elClock.innerText = timeStr;

  const elDate = document.getElementById('liveBrasiliaDate');
  if (elDate) elDate.innerText = fullDateStr;
}

export function startLiveBrasiliaSync() {
  updateLiveBrasiliaClock();
  if (!liveClockInterval) {
    liveClockInterval = setInterval(updateLiveBrasiliaClock, 1000);
  }
  fetchServerTime();
}

export async function fetchServerTime() {
  try {
    const res = await fetch('/api/time');
    const data = await res.json();
    if (data.server_time) {
      syncServerTime(data.server_time);
    }
  } catch (e) {
    // Fallback para relógio local com timezone America/Sao_Paulo
  }
}

const formatTime = formatMessageTime;
