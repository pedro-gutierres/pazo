import { requireWorkspaceManager } from './route-auth';
import { routeResponse, unmatchedRoute } from './route-io';
import { readSimulationInput, runAttendanceSimulation, simulationRoute } from '../attendance';
import { ASSISTANT_RESPONSE_HEADERS, assistantError } from '../shared/assistant-http';
import { AppError } from '../shared/errors';
import { logError } from '../shared/log';
import type { DispatchContext } from './dispatcher';
import { registeredAttendance } from '../app/attendance/attendance-registration';
import { resolveSimulationProfile } from '../app/attendance/connection-impact';
import { simulatedOnlinePayment } from '../app/integrations/online-payments';

export async function handleAttendanceSimulationRoute({
  request,
  env,
  url,
  portal,
}: DispatchContext) {
  const unmatched = unmatchedRoute({ simulationRoute }, request, url);
  if (unmatched) return unmatched;
  const business = await requireWorkspaceManager(request, env, portal);
  try {
    const input = await readSimulationInput(request);
    const result = await runAttendanceSimulation(env, business, input, {
      resolveRegistered: registeredAttendance,
      resolveOnlinePayment: simulatedOnlinePayment,
      resolveProfile: resolveSimulationProfile,
    });
    return routeResponse(simulationRoute, result, 200, ASSISTANT_RESPONSE_HEADERS);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logError('SIMULATION_REQUEST_FAILED', {
      tenant_id: business.tenant.id,
      channel: 'simulation',
      error,
    });
    throw assistantError(503, 'Não foi possível acessar o simulador agora. Tente novamente.');
  }
}
