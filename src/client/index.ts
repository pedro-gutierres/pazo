import { channelNames, channelPages, channelTab, towerPath } from '../dashboard-navigation';
import { chatApi } from './chat-api';
import { configApi } from './config-api';

// Bridge for the existing page scripts. Feature APIs themselves use explicit imports.
window.pazoData = Object.freeze({ chat: chatApi, config: configApi,navigation:{ channelNames,channelPages,channelTab,towerPath } });
