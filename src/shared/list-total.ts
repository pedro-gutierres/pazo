/**
 * Lista com corte fixo e o total sem o corte, numa consulta só: a coluna abaixo é calculada
 * antes do `LIMIT`, então a contagem sempre bate com a lista. A tela usa o total para avisar
 * quando mostra só uma parte, e nenhuma pendência some sem aviso.
 */
export const totalColumn = 'count(*) OVER () AS total';

/** Separa o total (repetido em cada linha pela coluna acima) das linhas da lista. */
export function splitTotal<Row extends { total: number }>(rows: Row[]) {
  return {
    items: rows.map(({ total: _total, ...row }) => row),
    total: rows[0]?.total ?? 0,
  };
}
