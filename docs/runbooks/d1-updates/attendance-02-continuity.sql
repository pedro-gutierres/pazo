ALTER TABLE conversations ADD COLUMN attendance_voice TEXT;
ALTER TABLE messages ADD COLUMN ingested_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN typing_requested INTEGER NOT NULL DEFAULT 0;

UPDATE rules SET behavior_json=json_remove(behavior_json,'$.voice_reply_percentage')
WHERE json_type(behavior_json,'$.voice_reply_percentage') IS NOT NULL;
