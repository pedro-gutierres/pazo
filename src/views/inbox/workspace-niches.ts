import { businessNiches } from '../../workspace-modules';

export const workspaceNicheOptions = Object.entries(businessNiches)
  .map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
