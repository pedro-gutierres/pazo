import type { PlanCard } from '../billing/billing-types';
import type { PortalContextSummary } from '../../shared/types';

interface DashboardContext {
  workspaceSlug?: string;
  userSlug?: string;
  userName?: string;
  portal?: PortalContextSummary;
  billingOffers?: PlanCard[];
}

function readDashboardContext(): DashboardContext {
  const data = typeof document === 'undefined' ? null : document.getElementById('pazo-context');
  try {
    return JSON.parse(data?.textContent || '{}') ?? {};
  } catch {
    return {};
  }
}

export const dashboardContext = readDashboardContext();
