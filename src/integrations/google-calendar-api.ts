// Google Agenda: o ocupado da agenda principal e os eventos que o Pazo grava nela.
// A leitura pede só início, fim, situação e a etiqueta do Pazo (`fields`): título, descrição,
// convidados e local nunca chegam ao Pazo.
import { integrationFetch, IntegrationHttpError } from './integration-http';
import type { IntegrationRuntime } from './integration-provider';

export const GOOGLE_EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
export const GOOGLE_BUSY_FIELDS =
  'items(id,status,transparency,start,end,extendedProperties/private),nextPageToken';
/** Etiqueta privada que marca os eventos criados pelo Pazo. */
export const PAZO_APPOINTMENT_PROPERTY = 'pazo_appointment';
/** Etiqueta privada com o negócio: na mesma conta, o horário de outro negócio ocupa. */
export const PAZO_TENANT_PROPERTY = 'pazo_tenant';
/** Quem espera o ocupado é o cliente na conversa: sem novas tentativas e com pouco tempo. */
const BUSY_TIMEOUT_MS = 3_000;
const MAX_PAGES = 10;

/** Um período ocupado: com hora (RFC3339, como o Google mandou) ou dias inteiros (fim exclusivo). */
export type GoogleBusyItem =
  | { kind: 'time'; start: string; end: string }
  | { kind: 'day'; start: string; end: string };

interface GoogleEventTime {
  date?: string;
  dateTime?: string;
}

interface GoogleEventItem {
  status?: string;
  transparency?: string;
  start?: GoogleEventTime;
  end?: GoogleEventTime;
  extendedProperties?: { private?: Record<string, string> };
}

interface GoogleEventsPage {
  items?: GoogleEventItem[];
  nextPageToken?: string;
}

function busyItem(item: GoogleEventItem, tenantId: string): GoogleBusyItem | null {
  if (item.status === 'cancelled' || item.transparency === 'transparent') return null;
  const own = item.extendedProperties?.private;
  if (own?.[PAZO_APPOINTMENT_PROPERTY] && own[PAZO_TENANT_PROPERTY] === tenantId) return null;
  if (item.start?.dateTime && item.end?.dateTime)
    return { kind: 'time', start: item.start.dateTime, end: item.end.dateTime };
  if (item.start?.date && item.end?.date)
    return { kind: 'day', start: item.start.date, end: item.end.date };
  return null;
}

/** Períodos ocupados da agenda principal entre `timeMin` e `timeMax` (RFC3339). */
export async function listGoogleBusy(
  runtime: IntegrationRuntime,
  accessToken: string,
  range: { timeMin: string; timeMax: string; tenantId: string },
): Promise<GoogleBusyItem[]> {
  const busy: GoogleBusyItem[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(GOOGLE_EVENTS_URL);
    url.search = new URLSearchParams({
      singleEvents: 'true',
      timeMin: range.timeMin,
      timeMax: range.timeMax,
      maxResults: '250',
      fields: GOOGLE_BUSY_FIELDS,
      ...(pageToken ? { pageToken } : {}),
    }).toString();
    const { data } = await integrationFetch<GoogleEventsPage>(runtime, {
      provider: 'google_calendar',
      operation: 'list_busy',
      url: url.toString(),
      bearer: accessToken,
      timeoutMs: BUSY_TIMEOUT_MS,
      retries: 0,
    });
    for (const item of data?.items ?? []) {
      const entry = busyItem(item, range.tenantId);
      if (entry) busy.push(entry);
    }
    pageToken = data?.nextPageToken;
    if (!pageToken) break;
  }
  return busy;
}

export interface GoogleEventInput {
  appointmentId: number;
  connectionId: number;
  tenantId: string;
  summary: string;
  /** `AAAA-MM-DD HH:MM` no relógio do negócio. */
  startLocal: string;
  endLocal: string;
  timeZone: string;
}

/**
 * Id fixo por ligação e agendamento (base32hex: `a`–`v` e dígitos). Criar de novo depois de
 * uma falha não duplica: o Google responde 409 e o Pazo atualiza o mesmo evento.
 */
export function googleEventId(connectionId: number, appointmentId: number) {
  return `pa${connectionId}a${appointmentId}`;
}

const localDateTime = (local: string) => `${local.replace(' ', 'T')}:00`;

function eventBody(input: GoogleEventInput) {
  return {
    status: 'confirmed',
    summary: input.summary,
    description: 'Marcado pelo Pazo.',
    start: { dateTime: localDateTime(input.startLocal), timeZone: input.timeZone },
    end: { dateTime: localDateTime(input.endLocal), timeZone: input.timeZone },
    extendedProperties: {
      private: {
        [PAZO_APPOINTMENT_PROPERTY]: String(input.appointmentId),
        [PAZO_TENANT_PROPERTY]: input.tenantId,
      },
    },
  };
}

interface GoogleSavedEvent {
  id?: string;
  etag?: string;
}

const gone = (error: unknown) =>
  error instanceof IntegrationHttpError && (error.status === 404 || error.status === 410);

async function patchEvent(
  runtime: IntegrationRuntime,
  accessToken: string,
  eventId: string,
  input: GoogleEventInput,
) {
  const { data } = await integrationFetch<GoogleSavedEvent>(runtime, {
    provider: 'google_calendar',
    operation: 'patch_event',
    method: 'PATCH',
    url: `${GOOGLE_EVENTS_URL}/${encodeURIComponent(eventId)}`,
    bearer: accessToken,
    json: eventBody(input),
  });
  return { eventId: data?.id ?? eventId, etag: data?.etag ?? null };
}

/** Cria ou atualiza o evento do agendamento. */
export async function upsertGoogleEvent(
  runtime: IntegrationRuntime,
  accessToken: string,
  input: GoogleEventInput,
  existing: { eventId: string } | null,
): Promise<{ eventId: string; etag: string | null }> {
  if (existing) {
    try {
      return await patchEvent(runtime, accessToken, existing.eventId, input);
    } catch (error) {
      if (!gone(error)) throw error;
    }
  }
  const id = googleEventId(input.connectionId, input.appointmentId);
  try {
    const { data } = await integrationFetch<GoogleSavedEvent>(runtime, {
      provider: 'google_calendar',
      operation: 'insert_event',
      method: 'POST',
      url: GOOGLE_EVENTS_URL,
      bearer: accessToken,
      json: { id, ...eventBody(input) },
      retries: 0,
    });
    return { eventId: data?.id ?? id, etag: data?.etag ?? null };
  } catch (error) {
    // Id já usado (criação anterior que não chegou a ser anotada, ou evento apagado).
    if (error instanceof IntegrationHttpError && error.status === 409)
      return patchEvent(runtime, accessToken, id, input);
    throw error;
  }
}

/** Apaga o evento; se ele já não existe no Google, está feito. */
export async function deleteGoogleEvent(
  runtime: IntegrationRuntime,
  accessToken: string,
  eventId: string,
): Promise<void> {
  try {
    await integrationFetch(runtime, {
      provider: 'google_calendar',
      operation: 'delete_event',
      method: 'DELETE',
      url: `${GOOGLE_EVENTS_URL}/${encodeURIComponent(eventId)}`,
      bearer: accessToken,
    });
  } catch (error) {
    if (!gone(error)) throw error;
  }
}
