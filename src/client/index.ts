import { catalogServices, professionalOffers, professionalScope } from '../catalog';
import { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab } from '../dashboard-navigation';
import { chatApi } from './chat-api';
import { configApi } from './config-api';
import { bookableOffers } from '../business-rules';

// Bridge for the existing page scripts. Feature APIs themselves use explicit imports.
window.pazoData = Object.freeze({
  chat: chatApi,
  config: configApi,
  bookableOffers,
  catalogServices, professionalOffers, professionalScope,
  navigation: { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab },
});
