import { apiFetch } from '../core/fetch';

export interface SendAttempt {
  threadId: string;
  requestId: string;
  message?: string;
  newThread?: boolean;
}

export class SupportError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly messageSaved = false,
  ) {
    super(message);
  }
}

export async function fetchSupport<T>(path: string, body?: SendAttempt): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), body ? 45_000 : 10_000);
  try {
    const response = await apiFetch(path, {
      signal: controller.signal,
      cache: 'no-store',
      ...(body
        ? {
            method: 'POST',
            keepalive: true,
            headers: { 'content-type': 'application/json' },
            // A tela aberta ajuda o suporte a orientar a partir de onde a pessoa está.
            body: JSON.stringify({ ...body, screen: location.hash.slice(1) || 'overview' }),
          }
        : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new SupportError(
        data.error || 'Não foi possível acessar a conversa.',
        response.status,
        data.code,
        data.messageSaved,
      );
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}
