import * as v from 'valibot';

const optionalText = v.optional(v.string());

export const openWhatsAppConversationBody = v.object({
  contact_id: optionalText,
  phone: optionalText,
});

export const customerStatusBody = v.object({
  returning_customer: v.optional(v.boolean()),
});

export const pauseConversationBody = v.object({
  paused: v.boolean(),
});

export const sendConversationMessageBody = v.object({
  text: optionalText,
});
