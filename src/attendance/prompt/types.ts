import type { FunnelDefinition } from '../../funnels/contract';
import type { WorkspaceModules } from '../../account/workspace-modules';
import type { ProfessionalRecord } from '../../shared/types';

export interface PromptContext {
  nowBrasiliaStr?: string;
  simulation?: boolean;
  support?: boolean;
  funnel?: FunnelDefinition | null;
  allowCatalogActions?: boolean;
  canBookCatalog?: boolean;
  returningCustomer?: boolean;
  modules?: WorkspaceModules;
  agendaEnabled?: boolean;
  existingAppointments?: {
    scheduled_at: string;
    duration?: string;
    professional_id?: number | null;
    professional_name?: string | null;
  }[];
  professionals?: ProfessionalRecord[];
}

export interface SystemPromptParts {
  staticPrompt: string;
  dynamicContext: string;
}
