-- A IA volta sozinha 12 h depois de uma transferência que ninguém da equipe respondeu.
ALTER TABLE conversations ADD COLUMN ai_resume_at TEXT;
ALTER TABLE conversations ADD COLUMN ai_auto_resumed_at TEXT;
CREATE INDEX conversations_ai_resume ON conversations(ai_resume_at) WHERE ai_resume_at IS NOT NULL;
