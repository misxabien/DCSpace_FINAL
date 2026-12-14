/**
 * Stored times are campus-local without an offset ("2026-09-27T20:30"), so the
 * server (UTC) can read them up to 8 hours off; the grace window absorbs that.
 */
const ENDED_GRACE_MS = 12 * 60 * 60 * 1000;

function eventEndMs(event: { startsAt?: string; endsAt?: string }) {
  const raw = String(event.endsAt || event.startsAt || "").trim();
  if (!raw) return null;
  const value = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59` : raw;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** True once the event's end (or start, when no end is set) is well in the past. */
export function hasEventEnded(
  event: { startsAt?: string; endsAt?: string },
  now = Date.now(),
) {
  const end = eventEndMs(event);
  return end !== null && end + ENDED_GRACE_MS < now;
}

/** "live" status that is still plausible right now (not left live after the event ended). */
export function isEventLiveNow(
  event: { status?: string; startsAt?: string; endsAt?: string },
  now = Date.now(),
) {
  return String(event.status || "") === "live" && !hasEventEnded(event, now);
}
