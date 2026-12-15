import type { StoredCatalogItem } from '../../shared/types';
import type { VerticalId } from '../../shared/vertical-contract';
import { getVertical, listVerticals } from '../runtime/verticals-registry';

/**
 * Monta as peças de gravação do detalhe do item do catálogo na vertical dona via registro,
 * sempre condicionadas à `revision` gravada em `catalog_items` no mesmo `batch`.
 */
export function buildCatalogDetailStatements(
  db: D1Database,
  tenantId: string,
  item: StoredCatalogItem,
  revision: string,
): D1PreparedStatement[] {
  const vertical: VerticalId =
    item.vertical ?? (!item.kind || item.kind === 'service' ? 'agenda' : 'store');
  return getVertical(vertical).catalog.buildDetailStatements(db, tenantId, item, revision);
}

/**
 * SQL que devolve o nome das referências ativas de todas as verticais registradas ao item `?2`
 * do negócio `?1`, usado para impedir exclusão ou invalidação de itens em uso.
 */
export function catalogReferencingSql(): string {
  return listVerticals()
    .map((vertical) => vertical.catalog.referencingSql())
    .filter(Boolean)
    .join('\n  UNION ALL ');
}
