// Proteção CSRF para rotas mutáveis (/api/*): valida Sec-Fetch-Site, Origin/Referer
// e exige cabeçalho customizado X-Requested-With em mutações autenticadas por cookie.
import { jsonResponse } from '../shared/http';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ALLOWED_X_REQUESTED_WITH = new Set(['pazo', 'xmlhttprequest']);

function hasSessionCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  return cookieHeader
    .split(';')
    .some(
      (part) =>
        part.trim().startsWith('auth_session=') && part.trim().length > 'auth_session='.length,
    );
}

export function enforceCsrfProtection(request: Request, url: URL): Response | null {
  if (!url.pathname.startsWith('/api/')) return null;
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) return null;

  // Webhooks externos são autenticados por assinatura HMAC própria, nunca por cookie de navegador.
  if (url.pathname === '/api/webhooks/stripe') return null;

  const secFetchSite = request.headers.get('Sec-Fetch-Site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return jsonResponse(
      { error: 'Requisição cross-site bloqueada pela proteção CSRF.', code: 'CSRF_BLOCKED' },
      403,
    );
  }

  const origin = request.headers.get('Origin')?.trim();
  if (origin) {
    if (origin === 'null' || origin !== url.origin) {
      return jsonResponse(
        { error: 'Origem da requisição não autorizada.', code: 'CSRF_ORIGIN_MISMATCH' },
        403,
      );
    }
  } else {
    const referer = request.headers.get('Referer')?.trim();
    if (referer) {
      try {
        if (new URL(referer).origin !== url.origin) {
          return jsonResponse(
            { error: 'Origem da requisição não autorizada.', code: 'CSRF_ORIGIN_MISMATCH' },
            403,
          );
        }
      } catch {
        return jsonResponse(
          { error: 'Origem da requisição inválida.', code: 'CSRF_ORIGIN_MISMATCH' },
          403,
        );
      }
    }
  }

  const cookieSession = hasSessionCookie(request.headers.get('Cookie'));
  const hasBearer = Boolean(request.headers.get('Authorization')?.startsWith('Bearer '));
  if (cookieSession && !hasBearer) {
    const xrw = request.headers.get('X-Requested-With')?.trim().toLowerCase();
    if (!xrw || !ALLOWED_X_REQUESTED_WITH.has(xrw)) {
      return jsonResponse(
        { error: 'Cabeçalho de proteção CSRF ausente ou inválido.', code: 'CSRF_HEADER_REQUIRED' },
        403,
      );
    }
  }

  return null;
}
