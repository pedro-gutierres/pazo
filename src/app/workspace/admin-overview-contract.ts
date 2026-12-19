import type { DeadLetterOccurrence } from '../../channels/core/dead-letter-contract';
import { defineRoute, responseOf } from '../../shared/api-contract';
import type { PresetId } from '../../shared/business-presets';
import type { WorkspaceModules } from '../../shared/types';

// Visão global da administração. Roda no painel e no Worker: não importe nada que dependa do Worker.

export interface AdminTenantOverview {
  id: string;
  name: string;
  preset_id: PresetId;
  vertical: string;
  niche_template: string | null;
  schedule_mode: string | null;
  is_test: number;
  test_label: string | null;
  created_at: string;
  ai_enabled: number;
  owner_name: string | null;
  owner_email: string | null;
  commercial_status: string | null;
  appointments_count: number;
  modules: WorkspaceModules;
  whatsapp_configured: boolean;
  training_complete: boolean;
}

export interface AdminOverviewResponse {
  tenants: AdminTenantOverview[];
  dead_letters: DeadLetterOccurrence[];
  stats: {
    dlq_24h: number;
    dlq_7d: number;
    tenants_total: number;
    preparing: number;
    active: number;
    tenants_whatsapp_connected: number;
  };
}

export const adminOverviewRoute = defineRoute({
  method: 'GET',
  path: '/api/admin/overview',
  response: responseOf<AdminOverviewResponse>(),
});
