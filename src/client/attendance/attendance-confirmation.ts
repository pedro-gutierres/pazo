import type { ImpactReviewRequired } from '../../attendance/profiles/attendance-profile-contract';
import { ApiError } from '../core/fetch';
import { confirmAction } from '../ui/confirmation-ui';

export async function saveWithImpact<T>(
  current: () => boolean,
  save: (impactId?: string) => Promise<T>,
) {
  try {
    return await save();
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'IMPACT_REVIEW_REQUIRED' || !current())
      throw error;
    const { impact } = error.payload as ImpactReviewRequired;
    const labels = impact.affectedAccounts.filter((a) => a.willPause).map((a) => a.label);
    if (!labels.length) throw error;
    const confirmed = await confirmAction({
      title: 'Pausar a IA e alterar as ofertas?',
      message:
        'A IA vai parar de responder em ' +
        labels.join(', ') +
        '. Revise as ofertas para ligar de novo.',
      action: 'Pausar e salvar',
    });
    if (confirmed && current()) return save(impact.impactId);
  }
}
