// Condição SQL que quem chama uma peça de gravação de outro domínio acrescenta ao comando, com os
// próprios parâmetros a partir de ?1. A peça numera os dela depois desses.

export type SqlGuard = { sql: string; binds: readonly unknown[] };

export const ALWAYS: SqlGuard = { sql: '1', binds: [] };

/** Devolve o marcador do n-ésimo parâmetro da peça (1, 2, …), depois dos parâmetros da condição. */
export function paramAfter(guard: SqlGuard) {
  return (position: number) => `?${guard.binds.length + position}`;
}
