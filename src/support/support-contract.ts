// Contratos do assistente de suporte da plataforma (painel e Worker).
// Não importe dependências do Worker.

export interface SupportSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface SupportMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface SupportTurn {
  requestId: string;
  status: 'pending' | 'failed';
  leaseUntil: number;
}

export interface SupportConversation {
  threadId: string;
  messages: SupportMessage[];
  before: string | null;
  turn: SupportTurn | null;
}

export interface SupportHistory {
  conversations: SupportSummary[];
  before: string | null;
}
