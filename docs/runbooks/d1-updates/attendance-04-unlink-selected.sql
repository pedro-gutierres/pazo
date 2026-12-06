-- Solta vínculos de Agenda e Loja que já têm ofertas compartilhadas.
-- As regras de origem permanecem para conferência.
DELETE FROM consultive_channel_rules
WHERE EXISTS (
  SELECT 1 FROM tenants t WHERE t.id=consultive_channel_rules.tenant_id AND (
    (t.vertical='agenda' AND EXISTS (
      SELECT 1 FROM agenda_attendance a WHERE a.tenant_id=t.id AND a.selection_version IS NOT NULL))
    OR (t.vertical='store' AND EXISTS (
      SELECT 1 FROM store_attendance s WHERE s.tenant_id=t.id))
  )
);
