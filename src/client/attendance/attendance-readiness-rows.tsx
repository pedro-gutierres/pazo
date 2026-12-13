import type { WorkspaceAccess } from '../../account/workspace-contract';
import { BUSINESS_PRESETS, offerPageVocabulary } from '../../shared/business-presets';
import type { SupportedChannel } from '../../shared/types';
import { Badge } from '../components';

export type ReadinessBlocker = WorkspaceAccess['channels'][SupportedChannel]['blockers'][number];
export type ReadinessAction = { label: string; tab: string; focus: string };

/** Pedidos e Orçamentos só atendem com a própria página de ofertas preenchida. */
export function ownOffersWords(access: WorkspaceAccess | null) {
  if (!access?.preset_id) return null;
  if (access.vertical !== 'orders' && access.vertical !== 'quotes') return null;
  const page = BUSINESS_PRESETS[access.preset_id].offerPages[0]?.page;
  return page ? offerPageVocabulary(access.preset_id, page, access.niche_template) : null;
}

export type AttendanceReadinessRow = {
  key: string;
  title: string;
  detail?: string;
  pending: boolean;
  action?: { label: string; onClick: () => void };
};

/** Requisitos de ativação de um canal, cada um com a situação e o atalho para resolver. */
export function AttendanceReadinessRows({ rows }: { rows: AttendanceReadinessRow[] }) {
  return (
    <>
      {rows.map((row) => (
        <tr key={row.key} class="align-top">
          <th scope="row" class="px-4 py-3 text-left font-semibold text-pz-ink">
            {row.title}
            {row.detail && (
              <span class="block text-[12px] font-normal text-pz-muted">{row.detail}</span>
            )}
          </th>
          <td class="px-4 py-3">
            <span class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <Badge tone={row.pending ? 'attention' : 'success'} marker>
                {row.pending ? 'Pendente' : 'Pronto'}
              </Badge>
              {row.action && (
                <button
                  type="button"
                  onClick={row.action.onClick}
                  class="text-left text-[13px] font-medium text-pz-ink underline underline-offset-2 hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
                >
                  {row.action.label}
                </button>
              )}
            </span>
          </td>
        </tr>
      ))}
    </>
  );
}
