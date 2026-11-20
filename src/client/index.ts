import { accountOverviewPath, channelNames, channelPages, channelTab } from '../dashboard-navigation';
import { chatApi } from './chat-api';
import { configApi } from './config-api';

// Bridge for the existing page scripts. Feature APIs themselves use explicit imports.
window.pazoData = Object.freeze({ chat: chatApi, config: configApi,navigation:{ accountOverviewPath,channelNames,channelPages,channelTab } });
