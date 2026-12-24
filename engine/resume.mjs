// Read-only, bounded projection; never use this as a state replacement.
import { buildAgenda, isClosedPending } from './schedule.mjs';
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const size = v => [...JSON.stringify(v)].length;
export const RESUME_CHAR_BUDGET = 6500;

export function excerpt(value, limit) {
  if (typeof value !== 'string') return value;
  const chars = [...value];
  if (chars.length <= limit) return value;
  const marker = '�����ԡ���', rest = Math.max(0, limit - [...marker].length);
  const head = Math.ceil(rest * 0.65);
  return chars.slice(0, head).join('') + marker + chars.slice(chars.length - (rest - head)).join('');
}

function brief(value, depth = 0) {
  if (typeof value === 'string') return excerpt(value, depth === 0 ? 130 : 100);
  if (Array.isArray(value)) return value.slice(-2).map(v => brief(v, depth + 1));
  if (obj(value)) {
    if (depth > 3) return '�����ԭ����';
    return Object.fromEntries(Object.entries(value).slice(0, 8).map(([k, v]) => [k, brief(v, depth + 1)]));
  }
  return value;
}

// Preserve priority order, with an explicit per-section limit even as the world grows.
function pack(entries, budget) {
  const result = {};
  for (const [k, v] of entries) {
    if (v === undefined) continue;
    const next = { ...result, [k]: v };
    if (size(next) <= budget) result[k] = v;
  }
  return result;
}
const prioritize = (source, order) => [...new Set([...order, ...Object.keys(source)])]
  .filter(k => Object.hasOwn(source, k)).map(k => [k, source[k]]);

// Keep a small, dedicated calendar budget ahead of normal context. If crowded,
// retain the earliest (including overdue) entries and report the omitted count.
export function agendaPreview(pending, asOf) {
  const agenda = buildAgenda(pending, asOf);
  const events = [];
  for (const item of agenda.events.slice(0, 6)) {
    const next = { ...item, description: excerpt(item.description, 72), status: excerpt(item.status, 40) };
    if (size([...events, next]) > 1150) break;
    events.push(next);
  }
  return { as_of: agenda.as_of, through: agenda.through, events, omitted: agenda.events.length - events.length, later_count: agenda.later_count };
}

export function eventPreview(event, limit = 220) {
  const summary = excerpt(event.resume_summary ?? event.public_summary, limit);
  return {
    revision: event.revision, date: event.date, importance: event.importance,
    public_summary: summary,
    ...(summary !== event.public_summary ? { excerpt: true } : {}),
    tags: (event.tags ?? []).slice(0, 5).map(v => excerpt(v, 24)),
    character_ids: (event.character_ids ?? []).slice(0, 6),
    ...(event.research ? { research_available: true } : {})
  };
}

export function buildResume({ save, revision, scenario, calculated_age, state, recent_events }) {
  const recent = recent_events.slice(-3);
  const people = state.characters;
  const activeIds = [...new Set([
    ...[...recent].reverse().flatMap(e => e.character_ids ?? []),
    ...Object.keys(state.relationships), ...Object.keys(people)
  ])].filter(id => Object.hasOwn(people, id));

  const player = pack(prioritize(state.player, [
    'name', 'education', 'location', 'health', 'finances', 'academic_approach',
    'academic_performance', 'personal_aspiration', 'romantic_feelings', 'historical_intervention',
    'table_tennis', 'birthday', 'financial_goal', 'gpt', 'previous_school', 'retained_memories'
  ]).filter(([k]) => !['possessions', 'age_at_start', 'age_is_estimate', 'birth_date'].includes(k)).map(([k, v]) => {
    if (k === 'academic_performance' && obj(v)) return [k, brief({ observed: v.observed, latest_exam: v.exam_history?.at(-1) })];
    return [k, brief(v)];
  }), 1050);

  const activePending = Object.entries(state.pending).filter(([, v]) => !isClosedPending(v));
  // IDs often contain dates; keep current commitments ahead of older ones, with stable ordering.
  activePending.sort(([ka, a], [kb, b]) => {
    const d = (k, v) => String(v?.date ?? v?.due_date ?? k.match(/\d{8}/)?.[0] ?? '').replaceAll('-', '');
    return d(kb, b).localeCompare(d(ka, a));
  });
  const pending = pack(activePending.map(([k, v]) => [k, obj(v) ? brief({ status: v.status, due_date: v.due_date, schedule_status: v.schedule_status, remind_days_before: v.remind_days_before, description: v.description, known_to_player: v.known_to_player, visibility: v.visibility }) : brief(v)]), 760);
  const pending_index = pack(activePending.filter(([k]) => !Object.hasOwn(pending, k)).map(([k,v]) => [k, excerpt(v?.status ?? '״̬δ��', 42)]), 240);

  const characters = pack(activeIds.map(id => {
    const c = people[id];
    return [id, brief({ name: c.name ?? null, role: c.role ?? null, known_to_player: c.known_to_player,
      public: { description: c.public?.description, appearance: c.public?.appearance },
      internal: { personality: c.internal?.personality },
      ...(state.relationships[id]?.status ? { relationship_status: state.relationships[id].status } : {}) })];
  }), 1050);
  const character_index = pack(activeIds.filter(id => !Object.hasOwn(characters, id)).map(id => [id, excerpt(people[id].name ?? people[id].role ?? 'δ����', 35)]), 340);

  const facts = pack(prioritize(state.facts, Object.keys(state.facts).filter(k => /correction/.test(k)).reverse()).map(([k,v]) => [k, brief(v)]), 350);
  const worldPublic = pack(prioritize(state.world.public, ['current_scene', 'city', 'school', 'time_of_day', 'country']).map(([k,v]) => [k, brief(v)]), 420);
  const worldHidden = pack(Object.entries(state.world.true_world).map(([k,v]) => [k, brief(v)]), 220);

  const result = {
    format: 'resume_brief_v2', save, revision, date: state.date,
    agenda: agendaPreview(state.pending, state.date),
    scenario: pack(prioritize(scenario, ['title', 'start_date', 'player_start', 'gpt_access']).map(([k,v]) => [k, brief(v)]), 290),
    calculated_age, character_count: Object.keys(people).length,
    state: { date: state.date, player, world: { public: worldPublic, true_world: worldHidden }, characters, pending, facts },
    character_index, pending_index,
    recent_events: recent.map((v, i) => eventPreview(v, i === recent.length - 1 ? 300 : 155)),
    omitted: { archived_pending: Object.keys(state.pending).length - activePending.length, active_pending: activePending.length - Object.keys(pending).length, characters_unlisted: Object.keys(people).length - Object.keys(characters).length - Object.keys(character_index).length, ledger_entries: state.ledger.length },
    warning: 'GM only. Bounded excerpts, not full state; missing fields are NOT absent. Never write excerpts back. Later events/corrections prevail. Use context --character <ID/name>, --section <path>, --event <revision>; recall/research as needed.'
  };
  // Absolute structural character cap including keys, indices and unusually long user-defined data.
  // The caller emits this as minified JSON; the character cap is not a tokenizer guarantee.
  const pruneMap = map => { const key = Object.keys(map).at(-1); if (key === undefined) return false; delete map[key]; return true; };
  while (size(result) > RESUME_CHAR_BUDGET) {
    if (pruneMap(character_index)) { result.omitted.characters_unlisted++; continue; }
    if (pruneMap(pending_index)) continue;
    if (pruneMap(worldHidden)) continue;
    if (result.recent_events.length > 1) { result.recent_events.shift(); continue; }
    if (pruneMap(characters)) { result.omitted.characters_unlisted++; continue; }
    if (pruneMap(pending)) { result.omitted.active_pending++; continue; }
    if (pruneMap(facts) || pruneMap(result.scenario) || pruneMap(player) || pruneMap(worldPublic)) continue;
    // Valid saves use short IDs, dates and revision numbers. If nonessential event fields are
    // unusually large, preserve the revision/date and current identity for targeted retrieval.
    result.recent_events = result.recent_events.map(({ revision, date, importance }) => ({ revision, date, importance, excerpt: true }));
    break;
  }
  return result;
}
