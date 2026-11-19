import { chatApi } from './chat-api.js';
import { configApi } from './config-api.js';

// Bridge for the existing page scripts. Feature APIs themselves use explicit imports.
window.pazoData = Object.freeze({ chat: chatApi, config: configApi });
