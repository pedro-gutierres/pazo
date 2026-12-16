import * as v from 'valibot';

// Peças comuns das conversas com a IA dentro do painel: suporte e simulador. Roda no painel e no
// Worker: não importe nada que dependa do Worker.

export const MAX_ASSISTANT_MESSAGE_LENGTH = 2_000;

export const invalidAssistantMessage = 'Envie uma mensagem válida com até 2.000 caracteres.';

/** Identificador criado pela tela: repetir o mesmo envio devolve a mesma resposta. */
export const assistantRequestId = v.pipe(
  v.string(invalidAssistantMessage),
  v.regex(/^[a-zA-Z0-9_-]{8,100}$/, invalidAssistantMessage),
);

export const assistantMessage = v.pipe(
  v.string(invalidAssistantMessage),
  v.trim(),
  v.maxLength(MAX_ASSISTANT_MESSAGE_LENGTH, invalidAssistantMessage),
);

/** Recusa de uma conversa com a IA: o que já ficou guardado e os campos a corrigir. */
export interface AssistantFailure {
  error: string;
  code?: string;
  messageSaved?: boolean;
  fieldErrors?: Record<string, string>;
}
