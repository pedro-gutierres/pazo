import type { RuleDefinition } from '../../rules';
import type { WorkspaceModules } from '../../account';
import type { SystemPromptParts } from '../../shared/claude';
import type { CatalogItem, ProfessionalRecord } from '../../shared/types';

import type { AttendanceSettings } from '../attendance-settings-contract';

export type { SystemPromptParts };

export interface PromptContext {
  nowBrasiliaStr?: string;
  simulation?: boolean;
  support?: boolean;
  rule?: RuleDefinition | null;
  settings?: AttendanceSettings;
  catalog?: readonly CatalogItem[];
  allowCatalogActions?: boolean;
  canBookCatalog?: boolean;
  returningCustomer?: boolean;
  customerProfile?: { name: string | null; tags: unknown; lastBooking: unknown };
  modules?: WorkspaceModules;
  agendaEnabled?: boolean;
  professionals?: ProfessionalRecord[];
}
