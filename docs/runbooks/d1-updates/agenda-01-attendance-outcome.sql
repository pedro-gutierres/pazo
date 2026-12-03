-- Confirmação de atendimento: guarda se o atendimento concluído já foi pago ou ainda está a receber.
ALTER TABLE appointments ADD COLUMN payment_status TEXT CHECK(payment_status IN ('pending','paid'));
