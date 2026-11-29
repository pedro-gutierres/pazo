import { dashboardState } from '../state';

export const activeChatChannel = () => dashboardState.activeChannel ?? 'whatsapp';
