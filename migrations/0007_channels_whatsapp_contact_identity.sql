ALTER TABLE conversations ADD COLUMN wa_contact_phone TEXT;
ALTER TABLE conversations ADD COLUMN wa_contact_bsuid TEXT;
CREATE INDEX whatsapp_conversation_phone ON conversations(channel_account_id,wa_contact_phone) WHERE wa_contact_phone IS NOT NULL;
CREATE INDEX whatsapp_conversation_bsuid ON conversations(channel_account_id,wa_contact_bsuid) WHERE wa_contact_bsuid IS NOT NULL;

ALTER TABLE whatsapp_contacts ADD COLUMN bsuid TEXT;
CREATE INDEX whatsapp_contact_bsuid ON whatsapp_contacts(tenant_id,phone_number_id,bsuid) WHERE bsuid IS NOT NULL;
ALTER TABLE messages ADD COLUMN wa_reply_to_id TEXT;
CREATE INDEX whatsapp_business_app_echoes ON messages(conversation_id,created_at)
  WHERE wa_origin='business_app' AND direction='out';

-- An echo can have the same second as the next question. In that case only a
-- reference to the exact message can establish which turn the person answered.
CREATE TRIGGER whatsapp_cancel_reply_on_business_app_echo AFTER INSERT ON messages
WHEN NEW.wa_origin='business_app' AND NEW.direction='out' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND reply_scheduled_for IS NOT NULL
    AND EXISTS (SELECT 1 FROM messages m WHERE m.id=last_inbound_msg_id AND m.status='received'
      AND (m.external_message_id=NEW.wa_reply_to_id OR (NEW.wa_reply_to_id IS NULL
        AND julianday(m.provider_received_at)<julianday(NEW.created_at))));
  UPDATE messages SET status='answered'
  WHERE conversation_id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND direction='in' AND status='received'
    AND (external_message_id=NEW.wa_reply_to_id OR (NEW.wa_reply_to_id IS NULL
      AND julianday(provider_received_at)<julianday(NEW.created_at)));
END;
