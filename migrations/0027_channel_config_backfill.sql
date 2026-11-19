-- Copy legacy WhatsApp choices into the channel map without changing any business fields.
UPDATE tenants SET bot_config = json_set(bot_config, '$.channels.whatsapp', json(json_patch('{}', json_object(
  'tone', json_extract(bot_config,'$.tone'),
  'voice_replies', json_extract(bot_config,'$.voice_replies'),
  'price_strategy', json_extract(bot_config,'$.price_strategy'),
  'prices_note', json_extract(bot_config,'$.prices_note'),
  'unfilled_fallback', json_extract(bot_config,'$.unfilled_fallback'),
  'send_secondary_contact_on_finish', json_extract(bot_config,'$.send_secondary_contact_on_finish'),
  'message_style', json_extract(bot_config,'$.message_style'),
  'emoji_style', json_extract(bot_config,'$.emoji_style'),
  'booking_guidance', json_extract(bot_config,'$.booking_guidance'),
  'custom_instructions', json_extract(bot_config,'$.custom_instructions')
))))
WHERE json_valid(bot_config) AND json_type(bot_config,'$.channels.whatsapp') IS NULL;

UPDATE tenants SET bot_config=json_set(bot_config,'$.channels.whatsapp.voice_replies',json('true'))
WHERE json_valid(bot_config) AND json_type(bot_config,'$.voice_replies')='true'
  AND json_type(bot_config,'$.channels.whatsapp.voice_replies')='integer';
UPDATE tenants SET bot_config=json_set(bot_config,'$.channels.whatsapp.voice_replies',json('false'))
WHERE json_valid(bot_config) AND json_type(bot_config,'$.voice_replies')='false'
  AND json_type(bot_config,'$.channels.whatsapp.voice_replies')='integer';
UPDATE tenants SET bot_config=json_set(bot_config,'$.channels.whatsapp.send_secondary_contact_on_finish',json('true'))
WHERE json_valid(bot_config) AND json_type(bot_config,'$.send_secondary_contact_on_finish')='true'
  AND json_type(bot_config,'$.channels.whatsapp.send_secondary_contact_on_finish')='integer';
UPDATE tenants SET bot_config=json_set(bot_config,'$.channels.whatsapp.send_secondary_contact_on_finish',json('false'))
WHERE json_valid(bot_config) AND json_type(bot_config,'$.send_secondary_contact_on_finish')='false'
  AND json_type(bot_config,'$.channels.whatsapp.send_secondary_contact_on_finish')='integer';

-- The channel object is now the only source for attendance choices.
UPDATE tenants SET bot_config=json_remove(bot_config,
  '$.tone', '$.voice_replies', '$.price_strategy', '$.prices_note',
  '$.unfilled_fallback', '$.send_secondary_contact_on_finish',
  '$.message_style', '$.emoji_style', '$.booking_guidance', '$.custom_instructions')
WHERE json_valid(bot_config);
