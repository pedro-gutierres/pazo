export type DeadLetterQueue = 'pazo-inbox-dlq' | 'pazo-whatsapp-import-dlq';

export interface DeadLetterOccurrence {
  queue_name: DeadLetterQueue;
  channel: 'whatsapp' | 'instagram' | null;
  job_kind: 'inbound' | 'reply' | 'import' | 'unknown';
  created_at: number;
}
