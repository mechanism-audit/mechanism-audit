// A durable local suppression outbox; the gateway is idempotent and does not unsuppress.
// Missing migration, malformed targets, transport errors or an unfinished batch block sending.
const normalizeReason = reason => ({'reply-stop':'reply-stop','reply_stop':'reply-stop',
  'bounced':'bounced','undeliverable':'undeliverable'}[reason] || 'opt-out');

export async function flushSuppressions(db, coordinator, limit = 8) {
  if (!coordinator) return false;
  try {
    const {results} = await db.prepare('SELECT target,reason,revision FROM coordination_suppression_outbox WHERE revision > acknowledged_revision ORDER BY target LIMIT ?').bind(limit).all();
    if (!Array.isArray(results)) return false;
    for (const row of results) {
      if (typeof row.target !== 'string' || !row.target || row.target !== row.target.trim()) return false;
      const target = row.target.startsWith('@') ? {domain:row.target.slice(1)} : {recipient:row.target};
      if (!(await coordinator('suppress',{...target,reason:normalizeReason(row.reason)}))) return false;
      // Don't acknowledge a later revision that arrived during the remote call.
      await db.prepare('UPDATE coordination_suppression_outbox SET acknowledged_revision=? WHERE target=? AND revision=?')
        .bind(row.revision,row.target,row.revision).run();
    }
    return !(await hasPendingSuppressions(db));
  } catch { return false; }
}
export async function hasPendingSuppressions(db) {
  const r = await db.prepare('SELECT 1 AS pending FROM coordination_suppression_outbox WHERE revision > acknowledged_revision LIMIT 1').first();
  return !!r;
}
