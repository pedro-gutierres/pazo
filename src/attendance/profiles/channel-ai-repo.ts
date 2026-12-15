/**
 * Peça de gravação do atendimento: desliga a IA dos canais indicados só se a gravação anterior
 * do mesmo lote alterou exatamente uma linha. `instagram`: id da conta, 'all' ou null.
 */
export function assertAttendanceConditionStatement(
  db: D1Database,
  conditionSql: string,
  args: readonly unknown[],
): D1PreparedStatement {
  return db.prepare(`INSERT INTO attendance_assert(ok) SELECT (${conditionSql})`).bind(...args);
}

export function pauseChannelAiAfterStatement(
  db: D1Database,
  tenantId: string,
  target: { whatsapp: boolean; instagram: number | 'all' | null },
): D1PreparedStatement {
  return db
    .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
      WHERE tenant_id=?1 AND changes()=1 AND ((?2=1 AND channel='whatsapp' AND status='connected')
        OR (channel='instagram' AND (?3='all' OR id=?3)))`)
    .bind(tenantId, Number(target.whatsapp), target.instagram);
}
