import { quotesOperations } from '../runtime/verticals-registry';

// Fachada de Orçamentos para as rotas e o agendador: a vertical só entra pelo registro.

export const getQuotesAttendanceState = quotesOperations.getAttendanceState;
export const saveQuotesAttendanceConfig = quotesOperations.saveAttendanceConfig;
export const listWorkspaceQuotes = quotesOperations.listQuotes;
export const applyQuoteAction = quotesOperations.applyAction;
export const quotesSummary = quotesOperations.summary;
export const runQuoteFollowUps = quotesOperations.runFollowUps;
export const settleQuoteCharge = quotesOperations.settleCharge;
export const seedQuotesAttendanceStatement = quotesOperations.seedAttendanceStatement;
export const saveQuotesPix = quotesOperations.savePix;
