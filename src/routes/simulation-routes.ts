import {
  readSimulationInput,
  runAttendanceSimulation,
  type ResolveRegisteredAttendance,
  type SimulationBusiness,
} from '../attendance';
import { assistantResponse } from '../shared/assistant-http';
import { AppError } from '../shared/errors';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';

export async function handleAttendanceSimulationRoute(
  request: Request,
  env: Env,
  business: SimulationBusiness,
  resolveRegistered?: ResolveRegisteredAttendance,
): Promise<Response> {
  if (!business.canManageWorkspace) {
    return assistantResponse({ error: 'Acesso permitido apenas ao administrador.' }, 403);
  }
  if (request.method !== 'POST') {
    return assistantResponse({ error: 'Método não permitido.' }, 405);
  }
  try {
    const input = await readSimulationInput(request);
    const result = await runAttendanceSimulation(env, business, input, resolveRegistered);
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
