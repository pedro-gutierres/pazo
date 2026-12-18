import { findArchivedWorkspace, markWorkspaceDeleted, unmarkWorkspaceDeleted } from '../../account';
import { whatsAppImportPrefix } from '../../channels';
import { AppError } from '../../shared/errors';
import { logError } from '../../shared/log';
import { businessMediaPrefix, deleteStoredPrefix } from '../../shared/media';
import type { Env } from '../../shared/types';
import { eraseBusinessData } from './business-deletion-repo';

const sameName = (a: string, b: string) =>
  a.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR') ===
  b.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');

/**
 * Exclui de vez um negócio arquivado: conversas, contatos, agenda, pedidos, orçamentos, cobranças,
 * ofertas, atendimento e arquivos. Pede o nome digitado, para ninguém excluir por engano.
 */
export async function deleteArchivedBusiness(
  env: Env,
  ownerUserId: number,
  slug: string,
  typedName: string,
) {
  const business = await findArchivedWorkspace(env.DB, slug, ownerUserId);
  if (!business)
    throw new AppError(404, 'WORKSPACE_NOT_FOUND', 'Só dá para excluir um negócio arquivado.');
  if (!sameName(typedName, business.name))
    throw new AppError(400, 'NAME_MISMATCH', 'Digite o nome do negócio do jeito que aparece.');
  if (!(await markWorkspaceDeleted(env.DB, business.id, ownerUserId)))
    throw new AppError(409, 'DELETE_FAILED', 'Não deu para excluir agora. Tente de novo.');
  try {
    await eraseBusinessData(env.DB, business.id);
  } catch (error) {
    await unmarkWorkspaceDeleted(env.DB, business.id);
    logError('BUSINESS_DELETE_FAILED', { error, tenant_id: business.id });
    throw new AppError(500, 'DELETE_FAILED', 'Não deu para excluir agora. Tente de novo.');
  }
  const bucket = env.MEDIA_BUCKET;
  if (!bucket) return;
  try {
    await deleteStoredPrefix(bucket, businessMediaPrefix(business.id));
    await deleteStoredPrefix(bucket, whatsAppImportPrefix(business.id));
  } catch (error) {
    // Os dados já saíram; um arquivo que ficou não volta a aparecer em lugar nenhum.
    logError('BUSINESS_MEDIA_DELETE_FAILED', { error, tenant_id: business.id });
  }
}
