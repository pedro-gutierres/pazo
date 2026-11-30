// Interceptor para injetar X-Requested-With (CSRF) em todas as chamadas /api/* e
// X-Workspace-Slug dinamicamente sempre que houver um workspaceSlug ativo
if (typeof window !== 'undefined' && window.fetch) {
  const _pazoOrigFetch = window.fetch;
  window.fetch = function (input, init) {
    const request = input instanceof Request ? input : null;
    const url = request ? new URL(request.url) : null;
    const path =
      url?.origin === window.location.origin
        ? url.pathname + url.search
        : typeof input === 'string'
          ? input
          : '';
    if (path.startsWith('/api/')) {
      const headers = new Headers(init?.headers ?? request?.headers);
      if (!headers.has('X-Requested-With')) {
        headers.set('X-Requested-With', 'Pazo');
      }
      const activeSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
      if (
        activeSlug &&
        !path.startsWith('/api/overview') &&
        path !== '/api/team' &&
        !/^\/api\/team[/?]/.test(path) &&
        path !== '/api/support' &&
        !/^\/api\/support[/?]/.test(path) &&
        !headers.has('X-Workspace-Slug')
      ) {
        headers.set('X-Workspace-Slug', activeSlug);
      }
      init = { ...init, headers };
    }
    return _pazoOrigFetch.call(this, input, init);
  };
}
