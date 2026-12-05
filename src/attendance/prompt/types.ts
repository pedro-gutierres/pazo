import type { RuleDefinition } from '../../rules/contract';
import type { WorkspaceModules } from '../../account/workspace-modules';
import type { SystemPromptParts } from '../../shared/claude';
import type { ProfessionalRecord } from '../../shared/types';

export type { SystemPromptParts };

export interface PromptContext {
  nowBrasiliaStr?: string;
  simulation?: boolean;
  support?: boolean;
  rule?: RuleDefinition | null;
  allowCatalogActions?: boolean;
  canBookCatalog?: boolean;
  returningCustomer?: boolean;
  customerProfile?: { name: string | null; tags: unknown; lastBooking: unknown };
  modules?: WorkspaceModules;
  agendaEnabled?: boolean;
  professionals?: ProfessionalRecord[];
}
