// Interceptor para injetar X-Requested-With (CSRF) em todas as chamadas /api/* e
// X-Workspace-Slug dinamicamente sempre que houver um workspaceSlug ativo
if (typeof window !== 'undefined' && window.fetch) {
  const _pazoOrigFetch = window.fetch;
  window.fetch = function (input, init) {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      init = init || {};
      const headers = new Headers(init.headers || {});
      if (!headers.has('X-Requested-With')) {
        headers.set('X-Requested-With', 'Pazo');
      }
      const activeSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
      if (
        activeSlug &&
        !input.startsWith('/api/overview') &&
        input !== '/api/team' &&
        !/^\/api\/team[/?]/.test(input) &&
        input !== '/api/support' &&
        !/^\/api\/support[/?]/.test(input) &&
        !headers.has('X-Workspace-Slug')
      ) {
        headers.set('X-Workspace-Slug', activeSlug);
      }
      init.headers = headers;
    }
    return _pazoOrigFetch.call(this, input, init);
  };
}
