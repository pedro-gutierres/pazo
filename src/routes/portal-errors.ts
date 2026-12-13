import { htmlResponse, jsonResponse, SECURITY_HEADERS } from '../shared/http';
export function portalNotFoundResponse(url: URL, portalKind: 'main' | 'team'): Response {
  if (url.pathname.startsWith('/api/')) {
    return jsonResponse({ error: 'Rota indisponível neste portal.' }, 404);
  }
  if (portalKind === 'team') {
    return htmlResponse(
      '<!DOCTYPE html><html lang="pt-BR"><body><h2>Página não encontrada</h2></body></html>',
      404,
    );
  }
  return new Response('not found', { status: 404, headers: SECURITY_HEADERS });
}
