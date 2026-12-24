// Calendar projection. No real-world clock, background job or mutation of a save.
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const DAY = 86400000;
export const DEFAULT_REMINDER_DAYS = 3;
export const DEFAULT_AGENDA_DAYS = 30;
const statuses = new Set(['scheduled', 'completed', 'cancelled', 'missed']);
export const dateOK = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const shift = (date, days) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
const diff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
const legacyClosed = item => /^(?:��?���|��?����|����|��?ȡ��|��?�ر�|��?���|��?ʧЧ|��?����|������Լʱ���ѹ�)/.test(String(item?.status ?? '').trim());

export function isClosedPending(item) {
  return statuses.has(item?.schedule_status) ? item.schedule_status !== 'scheduled' : legacyClosed(item);
}

// Older saves may have a free-form date or due_date. Only opt-in structured fields
// impose new validation, so historical hashes and legacy records remain valid.
export function validateSchedule(pending) {
  for (const [id, item] of Object.entries(pending)) {
    if (!object(item) || (!Object.hasOwn(item, 'schedule_status') && !Object.hasOwn(item, 'remind_days_before'))) continue;
    const path = `pending.${id}`;
    if (!dateOK(item.due_date)) throw new Error(`${path}.due_date must be YYYY-MM-DD`);
    if (item.schedule_status !== undefined && !statuses.has(item.schedule_status)) throw new Error(`${path}.schedule_status must be scheduled, completed, cancelled or missed`);
    if (item.remind_days_before !== undefined && (!Number.isInteger(item.remind_days_before) || item.remind_days_before < 0 || item.remind_days_before > 365)) throw new Error(`${path}.remind_days_before must be an integer from 0 to 365`);
  }
}

export function scheduledItems(pending, asOf) {
  return Object.entries(pending).filter(([, item]) => object(item) && dateOK(item.due_date) && !isClosedPending(item)).map(([id, item]) => {
    const days = diff(item.due_date, asOf);
    const lead = Number.isInteger(item.remind_days_before) ? item.remind_days_before : DEFAULT_REMINDER_DAYS;
    return {
      id, due_date: item.due_date, days_until: days, remind_days_before: lead,
      reminder_date: shift(item.due_date, -lead),
      phase: days < 0 ? 'overdue' : days === 0 ? 'due' : days <= lead ? 'reminder' : 'upcoming',
      known_to_player: item.known_to_player === true || item.visibility === 'public',
      ...(typeof item.status === 'string' ? { status: item.status } : {}),
      ...(typeof item.description === 'string' ? { description: item.description } : {})
    };
  }).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id));
}

// For planning a jump, include both events due by the target and events whose
// reminder window begins by then (even if their due date is later).
export function buildAgenda(pending, asOf, through = shift(asOf, DEFAULT_AGENDA_DAYS)) {
  if (!dateOK(through) || through < asOf) throw new Error('Agenda --through must be a valid YYYY-MM-DD on or after the current date');
  const items = scheduledItems(pending, asOf);
  const events = items.filter(item => item.due_date <= through || item.reminder_date <= through);
  return { as_of: asOf, through, events, later_count: items.length - events.length };
}

// Prevent a time jump from silently swallowing an already scheduled milestone.
// Reaching its date is allowed; leaving that date requires a disposition or a
// genuine reschedule. Pre-existing overdue items remain visible as overdue.
export function unresolvedCrossings(previous, next, fromDate, toDate) {
  if (toDate <= fromDate) return [];
  return scheduledItems(previous, fromDate).filter(item => {
    if (item.due_date < fromDate || item.due_date >= toDate) return false;
    const updated = next[item.id];
    if (object(updated) && isClosedPending(updated)) return false;
    return !object(updated) || !dateOK(updated.due_date) || updated.due_date < toDate;
  });
}
