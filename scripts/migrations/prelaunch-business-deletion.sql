-- Pré-lançamento: marca o negócio excluído de vez. Os dados dele são apagados; a linha fica
-- só para o histórico de cobrança, que continua apontando para ela.
ALTER TABLE tenants ADD COLUMN deleted_at TEXT;
