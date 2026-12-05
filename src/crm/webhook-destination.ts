import { AppError } from '../shared/errors';

const resolverUrl = 'https://cloudflare-dns.com/dns-query';
const cachedHosts = new Map<string, number>();
const cacheLimit = 256;

export type IntegrationFetch = (url: string, init: RequestInit) => Promise<Response>;

export class WebhookDestinationError extends AppError {
  declare readonly code: 'INVALID_DESTINATION' | 'DNS_UNAVAILABLE';

  constructor(code: WebhookDestinationError['code'], message: string) {
    super(code === 'DNS_UNAVAILABLE' ? 503 : 400, code, message);
  }
}

function blocked(): never {
  throw new WebhookDestinationError(
    'INVALID_DESTINATION',
    'Use um destino HTTPS público e sem credenciais.',
  );
}

function unavailable(): never {
  throw new WebhookDestinationError(
    'DNS_UNAVAILABLE',
    'Não foi possível verificar a resolução DNS do destino.',
  );
}

function publicIpv4(ip: string) {
  const [a, b, c] = ip.split('.').map(Number);
  if (a === undefined || b === undefined || c === undefined) return false;
  return (
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}

function publicIpv6(ip: string) {
  // Global unicast, excluding IETF protocol assignments, documentation and 6to4.
  const [first, second] = ip
    .slice(1, -1)
    .split(':')
    .map((part) => Number.parseInt(part || '0', 16));
  if (first === undefined || second === undefined) return false;
  return (
    first >= 0x2000 &&
    first < 0x4000 &&
    !(first === 0x2001 && (second < 0x200 || second === 0xdb8)) &&
    first !== 0x2002 &&
    !(first === 0x3fff && second < 0x1000)
  );
}

function checkHost(hostname: string): 'ip' | 'domain' {
  if (hostname.startsWith('[')) {
    if (!publicIpv6(hostname)) blocked();
    return 'ip';
  }
  if (/^[\d.]+$/.test(hostname)) {
    if (!publicIpv4(hostname)) blocked();
    return 'ip';
  }
  if (
    !hostname.includes('.') ||
    hostname.length > 253 ||
    /(?:^|\.)(?:localhost|local|internal|home\.arpa|onion)$/.test(hostname) ||
    !hostname.split('.').every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))
  )
    blocked();
  return 'domain';
}

export function parseWebhookUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return blocked();
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    /^https:\/\/[^/?#]*@/i.test(value.trim())
  )
    blocked();
  url.hostname = url.hostname.replace(/\.$/, '');
  checkHost(url.hostname);
  return url;
}

interface DnsAnswer {
  type: number;
  data: string;
  TTL: number;
}

async function resolveRecords(
  host: string,
  type: 'A' | 'AAAA',
  request: IntegrationFetch,
  signal: AbortSignal,
) {
  try {
    const query = new URL(resolverUrl);
    query.searchParams.set('name', host);
    query.searchParams.set('type', type);
    const response = await request(query.href, {
      headers: { accept: 'application/dns-json' },
      signal,
      redirect: 'manual',
    });
    if (!response.ok) {
      await response.body?.cancel();
      return unavailable();
    }
    const result = (await response.json()) as {
      Status?: number;
      TC?: boolean;
      Answer?: DnsAnswer[];
    };
    if (result.Status !== 0 || result.TC !== false) return unavailable();
    if (result.Answer === undefined) return [];
    if (!Array.isArray(result.Answer) || result.Answer.length > 64) return unavailable();
    return result.Answer;
  } catch {
    return unavailable();
  }
}

export async function verifyWebhookDestination(
  value: string,
  request: IntegrationFetch = fetch,
  signal?: AbortSignal,
  fresh = false,
) {
  const url = parseWebhookUrl(value);
  if (checkHost(url.hostname) === 'ip') return url;
  const host = url.hostname;
  const now = Date.now();
  if (!fresh && (cachedHosts.get(host) ?? 0) > now) return url;
  cachedHosts.delete(host);
  const deadline = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(2000)])
    : AbortSignal.timeout(2000);
  const resolutions = await Promise.allSettled([
    resolveRecords(host, 'A', request, deadline),
    resolveRecords(host, 'AAAA', request, deadline),
  ]);
  const records: DnsAnswer[] = [];
  for (const result of resolutions) {
    if (result.status === 'rejected') continue;
    records.push(...result.value);
  }

  let addresses = 0;
  let ttl = 10;
  for (const record of records) {
    if (
      !record ||
      typeof record.data !== 'string' ||
      !Number.isInteger(record.TTL) ||
      record.TTL < 0
    )
      return unavailable();
    ttl = Math.min(ttl, record.TTL);
    if (record.type === 5) {
      const alias = record.data.toLowerCase().replace(/\.$/, '');
      if (checkHost(alias) !== 'domain') return unavailable();
      continue;
    }
    if (record.type !== 1 && record.type !== 28) return unavailable();
    if (record.type === 1 && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(record.data)) return unavailable();
    if (record.type === 28 && !/^[a-f\d:.]+$/i.test(record.data)) return unavailable();
    const ip = record.type === 28 ? '[' + record.data + ']' : record.data;
    let canonical: string;
    try {
      canonical = new URL('https://' + ip).hostname;
    } catch {
      return unavailable();
    }
    if (checkHost(canonical) !== 'ip') return unavailable();
    addresses++;
  }

  if (!addresses || resolutions.some((result) => result.status === 'rejected'))
    return unavailable();
  if (ttl > 0) {
    const oldest = cachedHosts.keys().next().value;
    if (cachedHosts.size >= cacheLimit && oldest) cachedHosts.delete(oldest);
    cachedHosts.set(host, now + ttl * 1000);
  }
  return url;
}
