import type { AttendanceDefinition } from '../../rules';
import type { WorkspaceModules } from '../../account';
import type { SystemPromptParts } from '../../shared/claude';
import type { NichePack } from '../../shared/niche-pack-contract';
import type { CatalogItem, ProfessionalRecord } from '../../shared/types';

import type { AttendanceSettings } from '../profiles/attendance-settings-contract';

export type { SystemPromptParts };

export interface PromptContext {
  nowBrasiliaStr?: string;
  simulation?: boolean;
  support?: boolean;
  instructions?: string;
  addonInstructions?: readonly string[];
  rule?: AttendanceDefinition | null;
  settings?: AttendanceSettings;
  catalog?: readonly CatalogItem[];
  allowCatalogActions?: boolean;
  canBookCatalog?: boolean;
  returningCustomer?: boolean;
  customerProfile?: { name: string | null; tags: unknown; lastBooking: unknown };
  modules?: WorkspaceModules;
  agendaEnabled?: boolean;
  professionals?: ProfessionalRecord[];
  /** Pacote do nicho; as respostas vêm de `niche_answers` da configuração. */
  nichePack?: NichePack;
  /** "Como foi?" enviado nos últimos 3 dias nesta conversa, esperando a resposta do cliente. */
  returnCheckin?: { serviceName: string; days: number };
}
