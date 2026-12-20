import "server-only";
import { inTransaction, tidy, visitsDb } from "./db";

/** Deletes every record of one visitor. Returns the number of page views removed. */
export function deleteVisitorData(visitorId: string): number {
  const db = visitsDb();
  if (!db) return 0;
  return inTransaction(db, () => {
    const r = db.prepare("DELETE FROM pageviews WHERE visitor_id = ?").run(visitorId);
    db.prepare("DELETE FROM events WHERE visitor_id = ?").run(visitorId);
    db.prepare("DELETE FROM sessions WHERE visitor_id = ?").run(visitorId);
    db.prepare("DELETE FROM visitors WHERE id = ?").run(visitorId);
    return Number(r.changes);
  });
}

/**
 * Deletes every page view recorded from one IP address, with its events. Sessions that also had
 * views from other addresses keep those; sessions started from this address lose the address.
 */
export function deleteIpData(ip: string): number {
  const db = visitsDb();
  if (!db) return 0;
  return inTransaction(db, () => {
    const touched = db.prepare("SELECT DISTINCT session_id FROM pageviews WHERE ip = ?").all(ip).map((x) => String(x.session_id));
    const r = db.prepare("DELETE FROM pageviews WHERE ip = ?").run(ip);
    db.prepare("UPDATE sessions SET ip = '' WHERE ip = ?").run(ip);
    tidy(db, touched);
    return Number(r.changes);
  });
}
