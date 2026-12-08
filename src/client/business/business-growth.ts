import { canGrowPreset } from '../../shared/business-presets';
import { showToast } from '../core/feedback';
import { apiJson } from '../core/fetch';
import { selectNavigationTab } from '../core/router';
import { currentAccess, currentUser } from '../core/state';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { confirmAction } from '../ui/confirmation-ui';

/** Quem só tem Agenda pode passar a vender produtos (só o titular do negócio). */
export function canGrowToProducts(): boolean {
  const presetId = currentAccess.value?.preset_id;
  return (
    currentUser.value?.canManageBilling === true &&
    Boolean(presetId) &&
    canGrowPreset(presetId!, 'agenda_services_products')
  );
}

/**
 * Cresce o negócio para vender produtos junto da Agenda: confirma, grava, recarrega o acesso (o
 * menu ganha Produtos) e abre a página nova. Devolve se cresceu.
 */
export async function growToProducts(): Promise<boolean> {
  const confirmed = await confirmAction({
    title: 'Vender produtos por aqui também?',
    message: 'Aparece a página Produtos e a IA passa a oferecer o que você cadastrar.',
    action: 'Quero vender produtos',
  });
  if (!confirmed) return false;
  try {
    await apiJson('/api/workspace/grow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset_id: 'agenda_services_products' }),
    });
    await loadOnboarding();
    selectNavigationTab('produtos');
    return true;
  } catch (error) {
    showToast(
      error instanceof Error ? error.message : 'Não deu certo agora. Tente de novo.',
      'rose',
    );
    return false;
  }
}
