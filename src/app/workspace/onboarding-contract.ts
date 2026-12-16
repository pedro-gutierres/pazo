import type { WorkspaceAccess } from '../../account/workspace-contract';
import { agendaModeBody } from '../../agenda/agenda-contract';
import { defineRoute, responseOf } from '../../shared/api-contract';

// Preparação do negócio. Roda no painel e no Worker: não importe nada que dependa do Worker.

export const onboardingRoutes = {
  access: defineRoute({
    method: 'GET',
    path: '/api/onboarding',
    response: responseOf<{ access: WorkspaceAccess }>(),
  }),
  saveAgendaMode: defineRoute({
    method: 'POST',
    path: '/api/onboarding/agenda',
    body: agendaModeBody,
    response: responseOf<{ access: WorkspaceAccess }>(),
  }),
};
