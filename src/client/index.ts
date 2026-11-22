import { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab, simulationRoute } from '../dashboard-navigation';
import { chatApi } from './chat-api';
import { configApi } from './config-api';
import { bookableOffers } from '../business-rules';

// Bridge for the existing page scripts. Feature APIs themselves use explicit imports.
window.pazoData = Object.freeze({
  chat: chatApi,
  config: configApi,
  bookableOffers,
  navigation: { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab, simulationRoute },
});
