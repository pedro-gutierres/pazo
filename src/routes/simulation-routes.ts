import { requireWorkspaceManager } from './route-auth';
import { readSimulationInput, runAttendanceSimulation } from '../attendance';
import { assistantResponse } from '../shared/assistant-http';
import { AppError } from '../shared/errors';
import { logError } from '../shared/log';
import type { DispatchContext } from './dispatcher';
import { registeredAttendance } from '../app/attendance/attendance-registration';
import { resolveSimulationProfile } from '../app/attendance/connection-impact';
import { simulatedOnlinePayment } from '../app/integrations/online-payments';
export async function handleAttendanceSimulationRoute({ request, env, portal }: DispatchContext) {
  const business = await requireWorkspaceManager(request, env, portal);
  if (request.method !== 'POST') {
    return assistantResponse({ error: 'Método não permitido.' }, 405);
  }
  try {
    const input = await readSimulationInput(request);
    const result = await runAttendanceSimulation(env, business, input, {
      resolveRegistered: registeredAttendance,
      resolveOnlinePayment: simulatedOnlinePayment,
      resolveProfile: resolveSimulationProfile,
    });
    return assistantResponse(result);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logError('SIMULATION_REQUEST_FAILED', {
      tenant_id: business.tenant.id,
      channel: 'simulation',
      error,
    });
    return assistantResponse(
      { error: 'Não foi possível acessar o simulador agora. Tente novamente.' },
      503,
    );
  }
}
