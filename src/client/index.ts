import { catalogServices, professionalOffers, professionalScope } from '../catalog/catalog';
import { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab } from '../shared/dashboard-navigation';
import { escapeHtml } from '../shared/http';
import { chatApi } from './chat-api';
import { configApi } from './config-api';

// Bridge for the existing page scripts. Feature APIs themselves use explicit imports.
window.pazoData = Object.freeze({
  chat: chatApi,
  config: configApi,
  catalogServices, professionalOffers, professionalScope,
  escapeHtml,
  navigation: { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab },
});
window.escapeHtml = escapeHtml;
