// Motivos aceitos para uma consulta não filtrar por negócio.
export type ExceptionCategory =
  | 'rotina de manutenção ou fila sobre todos os negócios'
  | 'webhook da Stripe'
  | 'aviso de integração que chega sem o negócio'
  | 'linha localizada antes por negócio e atualizada por ID interno ou lease_token'
  | 'chave globalmente única no schema'
  | 'SQL dinâmico cujo WHERE já inclui tenant_id';

export interface TenantScopeException {
  file: string;
  snippet: string;
  category: ExceptionCategory;
  reason: string;
  occurrences?: number;
}

/** Trecho variável (`${...}`) dentro de um SQL do código. */
export const EXPR = '$' + '{...}';
