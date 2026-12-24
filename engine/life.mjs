import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { writePublicViews, writeGMView } from './views.mjs';
import { buildResume, eventPreview, agendaPreview } from './resume.mjs';
import { buildAgenda, validateSchedule, unresolvedCrossings } from './schedule.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const saveDir = process.env.LIFE_SAVE_DIR || join(root, 'saves');
const zeroHash = '0'.repeat(64);
const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const fail = msg => { throw new Error(msg); };
const requireObject = (x, name) => { if (!object(x)) fail(`${name} must be an object`); };
const hash = s => createHash('sha256').update(s).digest('hex');
const canonical = x => {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (object(x)) return `{${Object.keys(x).sort().map(k => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`;
  return JSON.stringify(x);
};
const readJson = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const parse = x => JSON.parse(x);
const dateOK = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

function savePath(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) fail('Invalid save ID; use letters, numbers, underscore or hyphen');
  return join(saveDir, `${id}.sqlite`);
}
function open(id, mustExist = true) {
  const file = savePath(id);
  if (mustExist && !existsSync(file)) fail(`Save not found: ${id}`);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
  return db;
}
function meta(db, k) {
  const r = db.prepare('SELECT value FROM metadata WHERE key=?').get(k);
  if (!r) fail(`Missing metadata: ${k}`);
  return r.value;
}
function latest(db) {
  const r = db.prepare('SELECT * FROM turns ORDER BY revision DESC LIMIT 1').get();
  if (!r) fail('Save has no turns');
  return r;
}
function rowEvent(r) {
  return { revision: r.revision, date: r.date, ...parse(r.event_json) };
}
function digest(scenario, seed, revision, date, state, event, previous) {
  return hash(canonical({ schema: 1, scenario, seed, revision, date, state, event, previous }));
}
function checkKeys(x) {
  if (object(x)) {
    for (const [k, v] of Object.entries(x)) {
      if (forbidden.has(k)) fail(`Forbidden key: ${k}`);
      checkKeys(v);
    }
  } else if (Array.isArray(x)) x.forEach(checkKeys);
}
function merge(old, patch) {
  if (!object(patch)) return structuredClone(patch);
  const result = object(old) ? structuredClone(old) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (forbidden.has(k)) fail(`Forbidden key: ${k}`);
    result[k] = object(v) ? merge(result[k], v) : structuredClone(v);
  }
  return result;
}
function validateState(state) {
  requireObject(state, 'state');
  checkKeys(state);
  if (!dateOK(state.date)) fail('Invalid state date; use YYYY-MM-DD');
  for (const k of ['player', 'world', 'characters', 'relationships', 'pending', 'facts']) requireObject(state[k], `state.${k}`);
  if (!Array.isArray(state.ledger)) fail('state.ledger must be an array');
  requireObject(state.world.public, 'state.world.public');
  requireObject(state.world.true_world, 'state.world.true_world');
  requireObject(state.player.gpt, 'state.player.gpt');
  if (state.player.birth_date !== null && (!dateOK(state.player.birth_date) || state.player.birth_date > state.date)) fail('Invalid player birth date');
  if (!Number.isInteger(state.player.age_at_start) || state.player.age_at_start < 0) fail('Invalid initial player age');
  for (const [id, c] of Object.entries(state.characters)) requireObject(c, `character ${id}`);
  validateSchedule(state.pending);
}
const importanceLevels = new Set(['everyday', 'major']);
const researchStatuses = new Set(['verified', 'partial', 'unavailable']);
const temporalRoles = new Set(['contemporary', 'retrospective', 'later_only']);
const confidenceLevels = new Set(['high', 'medium', 'low']);
function nonemptyString(v, path) {
  if (typeof v !== 'string' || !v.trim()) fail(`${path} must be a nonempty string`);
}
function stringArray(v, path, required = false) {
  if (!Array.isArray(v) || (required && !v.length)) fail(`${path} must be ${required ? 'a nonempty' : 'an'} array`);
  for (const x of v) nonemptyString(x, path);
}
function validateResearch(r, turnDate) {
  requireObject(r, 'event.research');
  if (r.as_of !== turnDate) fail('event.research.as_of must match the turn date');
  if (!researchStatuses.has(r.status)) fail('Invalid event.research.status');
  stringArray(r.questions, 'research.questions', true);
  stringArray(r.queries, 'research.queries', true);
  stringArray(r.unknowns, 'research.unknowns', r.status !== 'verified');
  for (const k of ['sources', 'facts', 'inferences', 'reactions']) if (!Array.isArray(r[k])) fail(`research.${k} must be an array`);
  if (r.status !== 'unavailable' && (!r.sources.length || !r.facts.length)) fail('Verified or partial research requires sources and grounded facts');
  if (r.status === 'unavailable' && (r.sources.length || r.facts.length)) fail('Unavailable research cannot claim supporting sources or facts; use partial if any reliable evidence exists');
  const sourceIds = new Set();
  for (const s of r.sources) {
    requireObject(s, 'research source');
    for (const field of ['id', 'url', 'title', 'relevance']) nonemptyString(s[field], `source.${field}`);
    if (sourceIds.has(s.id)) fail(`Duplicate research source ID: ${s.id}`);
    sourceIds.add(s.id);
    let url; try { url = new URL(s.url); } catch { fail(`Invalid source URL: ${s.url}`); }
    if (!['https:', 'http:'].includes(url.protocol)) fail(`Source URL must be a web URL: ${s.url}`);
    if (s.published_at !== null && (typeof s.published_at !== 'string' || !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(s.published_at))) fail('source.published_at must be a date, month, year or null');
    if (!temporalRoles.has(s.temporal_role)) fail('Invalid source.temporal_role');
    if (s.temporal_role === 'contemporary' && s.published_at !== null && s.published_at > turnDate.slice(0, s.published_at.length)) fail('A future publication cannot be marked contemporary');
  }
  for (const f of r.facts) {
    requireObject(f, 'research fact'); nonemptyString(f.claim, 'fact.claim'); stringArray(f.source_ids, 'fact.source_ids', true);
    for (const sid of f.source_ids) if (!sourceIds.has(sid)) fail(`Unknown fact source ID: ${sid}`);
  }
  for (const i of r.inferences) {
    requireObject(i, 'research inference'); nonemptyString(i.claim, 'inference.claim'); nonemptyString(i.basis, 'inference.basis');
    if (!confidenceLevels.has(i.confidence)) fail('Invalid inference confidence');
  }
  for (const reaction of r.reactions) {
    requireObject(reaction, 'research reaction');
    for (const field of ['actor', 'knowledge', 'channel', 'timing', 'response']) nonemptyString(reaction[field], `reaction.${field}`);
    if (!confidenceLevels.has(reaction.confidence)) fail('Invalid reaction confidence');
  }
}
function validateEvent(event) {
  requireObject(event, 'event');
  checkKeys(event);
  if (typeof event.public_summary !== 'string' || !event.public_summary.trim()) fail('Event requires a public_summary');
  for (const k of ['tags', 'character_ids']) {
    if (!Array.isArray(event[k]) || event[k].some(v => typeof v !== 'string')) fail(`event.${k} must be an array of strings`);
  }
  if (event.gm_notes !== undefined && typeof event.gm_notes !== 'string') fail('event.gm_notes must be a string');
  if (event.resume_summary !== undefined && (typeof event.resume_summary !== 'string' || !event.resume_summary.trim() || [...event.resume_summary].length > 360)) fail('event.resume_summary must be a nonempty string of at most 360 characters');
  if (event.importance !== undefined && !importanceLevels.has(event.importance)) fail('event.importance must be everyday or major');
}
function checkedEvent(event, state) {
  validateEvent(event);
  for (const id of event.character_ids) if (!Object.hasOwn(state.characters, id)) fail(`Unknown character referenced: ${id}`);
  if (event.importance === 'major' && !event.research) fail('Major events require a research dossier');
  if (event.research !== undefined) validateResearch(event.research, state.date);
}
function insert(db, scenario, seed, rev, state, event, prev) {
  const h = digest(scenario, seed, rev, state.date, state, event, prev);
  db.prepare('INSERT INTO turns (revision,date,state_json,event_json,prev_hash,hash) VALUES (?,?,?,?,?,?)')
    .run(rev, state.date, canonical(state), canonical(event), prev, h);
  return h;
}
function init(id, configPath) {
  const cfg = readJson(configPath);
  requireObject(cfg.scenario, 'scenario');
  checkKeys(cfg.scenario);
  validateState(cfg.state);
  checkedEvent(cfg.event, cfg.state);
  if (cfg.scenario.start_date !== cfg.state.date) fail('Initial date differs from scenario start date');
  const file = savePath(id);
  mkdirSync(saveDir, { recursive: true });
  // Exclusive creation: a previous save can never be overwritten.
  closeSync(openSync(file, 'wx'));
  let db;
  try {
    db = open(id);
    db.exec(`CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE turns (revision INTEGER PRIMARY KEY, date TEXT NOT NULL, state_json TEXT NOT NULL,
      event_json TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL UNIQUE);`);
    const seed = randomBytes(32).toString('hex');
    db.exec('BEGIN IMMEDIATE');
    const put = db.prepare('INSERT INTO metadata (key,value) VALUES (?,?)');
    put.run('schema', '1'); put.run('scenario', canonical(cfg.scenario)); put.run('seed', seed);
    const h = insert(db, cfg.scenario, seed, 0, cfg.state, cfg.event, zeroHash);
    db.exec('COMMIT');
    return { save: id, revision: 0, date: cfg.state.date, hash: h, ...safeSyncViews(db, id) };
  } catch (e) {
    if (db) { try { db.exec('ROLLBACK'); } catch {} db.close(); db = undefined; }
    unlinkSync(file); // newly created file only
    throw e;
  } finally { if (db) db.close(); }
}
function commit(id, inputPath) {
  return commitTurn(id, readJson(inputPath));
}
function quickSave(id, revision, payload) {
  requireObject(payload, 'turn payload');
  checkKeys(payload);
  const { date, changes = {}, importance, public_summary, resume_summary, gm_notes, tags = [], character_ids, research, ...extra } = payload;
  if (Object.keys(extra).length) fail(`Unknown quick-save fields: ${Object.keys(extra).join(', ')}`);
  const input = {
    expected_revision: revision, date, changes,
    event: { importance, public_summary, tags, character_ids: character_ids === undefined ? Object.keys(changes?.characters ?? {}) : character_ids,
      ...(resume_summary === undefined ? {} : { resume_summary }),
      ...(gm_notes === undefined ? {} : { gm_notes }), ...(research === undefined ? {} : { research }) }
  };
  const { save, revision: next, date: savedDate, view_status, warning, agenda } = commitTurn(id, input, true);
  return { save, revision: next, date: savedDate, view_status, ...(agenda ? { agenda } : {}), ...(warning ? { warning } : {}) };
}
function commitTurn(id, input, sameDayDefault = false) {
  if (!Number.isInteger(input.expected_revision)) fail('expected_revision must be an integer');
  if (!(sameDayDefault && input.date === undefined) && !dateOK(input.date)) fail('Invalid turn date');
  requireObject(input.changes, 'changes');
  if (Object.hasOwn(input.changes, 'date')) fail('Date must be supplied as a top-level turn field');
  checkKeys(input.changes);
  const db = open(id);
  try {
    db.exec('BEGIN IMMEDIATE');
    const last = latest(db);
    if (last.revision !== input.expected_revision) fail(`Revision conflict: actual ${last.revision}, expected ${input.expected_revision}`);
    if (sameDayDefault && input.date === undefined) input.date = last.date;
    if (input.date < last.date) fail('Time cannot move backward');
    const prev = parse(last.state_json);
    const state = merge(prev, input.changes);
    state.date = input.date;
    validateState(state);
    const crossings = unresolvedCrossings(prev.pending, state.pending, last.date, state.date);
    if (crossings.length) fail(`Unresolved scheduled event(s) crossed: ${crossings.map(item => `${item.id} (${item.due_date})`).join(', ')}. Stop at the date or explicitly complete, cancel, mark missed, or reschedule each item.`);
    if (canonical(prev.player.gpt) !== canonical(state.player.gpt)) fail('Permanent GPT ability cannot be changed during an ordinary turn');
    if (prev.player.birth_date !== null && prev.player.birth_date !== state.player.birth_date) fail('Established birth date cannot be changed in an ordinary turn');
    if (prev.player.age_at_start !== state.player.age_at_start) fail('Initial age cannot be changed in an ordinary turn');
    if (!importanceLevels.has(input.event?.importance)) fail('New turn requires event.importance: everyday or major');
    checkedEvent(input.event, state);
    const rev = last.revision + 1;
    const h = insert(db, parse(meta(db, 'scenario')), meta(db, 'seed'), rev, state, input.event, last.hash);
    db.exec('COMMIT');
    const agenda = agendaPreview(state.pending, state.date);
    return { save: id, revision: rev, date: input.date, hash: h,
      ...(agenda.events.length || agenda.omitted || agenda.later_count ? { agenda } : {}), ...safeSyncViews(db, id) };
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  finally { db.close(); }
}
function age(state, scenario) {
  const now = state.date;
  const born = state.player.birth_date;
  const basis = born || scenario.start_date;
  let years = Number(now.slice(0, 4)) - Number(basis.slice(0, 4));
  if (now.slice(5) < basis.slice(5)) years--;
  return { years: years + (born ? 0 : state.player.age_at_start), estimate: !born };
}
function syncViews(db, id, gm = false) {
  // Serialize exports with commits; the newest fully committed revision wins.
  db.exec('BEGIN IMMEDIATE');
  try {
    const last = latest(db), scenario = parse(meta(db, 'scenario')), state = parse(last.state_json);
    const events = gm
      ? db.prepare('SELECT revision,date,event_json FROM turns ORDER BY revision').all().map(rowEvent)
      : db.prepare("SELECT revision,date,json_extract(event_json, '$.public_summary') AS public_summary FROM turns ORDER BY revision").all();
    const data = { id, revision: last.revision, scenario, state, age: age(state, scenario), events };
    const dir = join(saveDir, id);
    const result = gm ? { path: writeGMView(dir, data), revision: last.revision } : writePublicViews(dir, data);
    db.exec('COMMIT');
    return result;
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function safeSyncViews(db, id) {
  try { return { view_status: 'updated', view: syncViews(db, id) }; }
  catch (e) { return { view_status: 'stale', warning: `Game saved successfully; readable views were not fully updated. Run sync ${id}. ${e.message}` }; }
}
function sync(id, gm = false) {
  const db = open(id);
  try { return syncViews(db, id, gm); } finally { db.close(); }
}
function context(id, opts = []) {
  const db = open(id);
  try {
    const last = latest(db), scenario = parse(meta(db, 'scenario'));
    const state = parse(last.state_json);
    const header = { save: id, revision: last.revision, date: last.date };
    const warning = 'GM context: do not expose private fields to the player.';
    if (opts.includes('--index')) return { ...header, characters: Object.fromEntries(Object.entries(state.characters).map(([key, c]) => [key, { name: c.name ?? null, role: c.role ?? null, known_to_player: c.known_to_player, relationship_status: state.relationships[key]?.status }])), pending: Object.fromEntries(Object.entries(state.pending).map(([key, p]) => [key, { status: p?.status, due_date: p?.due_date, schedule_status: p?.schedule_status, remind_days_before: p?.remind_days_before }])), warning };
    const values = flag => opts.flatMap((v, i) => {
      if (v !== flag) return [];
      if (!opts[i + 1] || opts[i + 1].startsWith('--')) fail(`${flag} requires a value`);
      return [opts[i + 1]];
    });
    const characterKeys = values('--character'), sectionKeys = values('--section'), eventKeys = values('--event');
    if ([characterKeys.length, sectionKeys.length, eventKeys.length].filter(Boolean).length > 1) fail('Choose one targeted context mode');
    if (eventKeys.length) {
      const events = eventKeys.map(k => {
        if (!/^\d+$/.test(k) || !Number.isSafeInteger(Number(k))) fail('Invalid event revision');
        const row = db.prepare('SELECT revision,date,event_json FROM turns WHERE revision=?').get(Number(k));
        if (!row) fail(`Unknown event revision: ${k}`);
        const event = rowEvent(row);
        if (opts.includes('--full')) return event;
        const { research, ...rest } = event;
        return research ? { ...rest, research_available: true } : rest;
      });
      return { ...header, events, warning };
    }
    if (sectionKeys.length) {
      const sections = Object.fromEntries(sectionKeys.map(path => {
        let value = state;
        for (const key of path.split('.')) {
          if (!key || forbidden.has(key) || value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) fail(`Unknown state section: ${path}`);
          value = value[key];
        }
        return [path, value];
      }));
      return { ...header, sections, warning };
    }
    if (characterKeys.length) {
      const ids = [...new Set(characterKeys.map(key => {
        if (Object.hasOwn(state.characters, key)) return key;
        const matches = Object.keys(state.characters).filter(id => state.characters[id].name === key);
        if (matches.length !== 1) fail(matches.length ? `Ambiguous character name: ${key}; use ID` : `Unknown character: ${key}`);
        return matches[0];
      }))];
      return { ...header, state: {
        characters: Object.fromEntries(ids.map(id => [id, state.characters[id]])),
        relationships: Object.fromEntries(ids.filter(id => Object.hasOwn(state.relationships, id)).map(id => [id, state.relationships[id]]))
      }, warning };
    }
    const recent = db.prepare('SELECT revision,date,event_json FROM turns ORDER BY revision DESC LIMIT 8').all().reverse().map(rowEvent);
    const all = state.characters;
    if (opts.includes('--compact') && !opts.includes('--full')) {
      return buildResume({ save: id, revision: last.revision, scenario, calculated_age: age(state, scenario), state, recent_events: recent });
    }
    if (!opts.includes('--full')) {
      const ids = new Set(recent.flatMap(e => e.character_ids || []));
      state.characters = Object.fromEntries([...ids].filter(id => Object.hasOwn(all, id)).map(id => [id, all[id]]));
      state.ledger = state.ledger.slice(-12);
    }
    return { save: id, revision: last.revision, hash: last.hash, scenario, calculated_age: age(state, scenario), character_count: Object.keys(all).length, state, recent_events: recent, warning };
  } finally { db.close(); }
}
function list() {
  if (!existsSync(saveDir)) return [];
  return readdirSync(saveDir).filter(n => n.endsWith('.sqlite')).sort().map(n => {
    const id = basename(n, '.sqlite');
    try { const db = open(id); try { const r = latest(db); return { id, title: parse(meta(db, 'scenario')).title, revision: r.revision, date: r.date }; } finally { db.close(); } }
    catch (e) { return { id, error: e.message }; }
  });
}
function resume(id, opts = []) {
  if (id) return context(id, ['--compact', ...opts]);
  const saves = list();
  if (saves.length === 1 && !saves[0].error) return context(saves[0].id, ['--compact', ...opts]);
  return { selection_required: saves.length > 1, saves };
}
function agenda(id, opts = []) {
  if (opts.length && (opts.length !== 2 || opts[0] !== '--through')) fail('Usage: life.mjs agenda <save> [--through YYYY-MM-DD]');
  const db = open(id);
  try {
    const last = latest(db), state = parse(last.state_json);
    return { save: id, revision: last.revision, ...buildAgenda(state.pending, state.date, opts[1]), warning: 'GM only. Reveal only known_to_player events; upcoming dates do not establish future outcomes.' };
  } finally { db.close(); }
}
function readSearchOpts(terms, defaultLimit) {
  let limit = defaultLimit, full = false, revision;
  const keywords = [];
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i];
    if (t === '--full') full = true;
    else if (t === '--limit' || t === '--revision') {
      const raw = terms[++i];
      if (!/^\d+$/.test(raw ?? '') || !Number.isSafeInteger(Number(raw))) fail(`${t} requires an integer`);
      if (t === '--limit') { limit = Number(raw); if (limit < 1 || limit > 30) fail('--limit must be 1�C30'); }
      else revision = Number(raw);
    } else if (t.startsWith('--')) fail(`Unknown search flag: ${t}`);
    else if (t.trim()) keywords.push(t.toLowerCase());
  }
  return { keys: [...new Set(keywords)], limit, full, revision };
}
function recall(id, terms) {
  const { keys, limit, full, revision } = readSearchOpts(terms, 5);
  if (!keys.length && revision === undefined) fail('Provide recall keywords, character IDs or --revision');
  const db = open(id);
  try {
    return db.prepare('SELECT revision,date,event_json FROM turns').all().map(row => {
      const e = rowEvent(row);
      const body = canonical(e).toLowerCase();
      const score = keys.filter(k => body.includes(k)).length;
      return { ...e, score };
    }).filter(e => (revision === undefined || e.revision === revision) && (!keys.length || e.score > 0))
      .sort((a, b) => b.score - a.score || b.revision - a.revision).slice(0, limit)
      .map(e => full ? e : { ...eventPreview(e), score: e.score });
  } finally { db.close(); }
}
function research(id, terms = []) {
  const { keys, limit, revision } = readSearchOpts(terms, 1);
  const db = open(id);
  try {
    return db.prepare('SELECT revision,date,event_json FROM turns ORDER BY revision DESC').all().map(rowEvent)
      .filter(e => e.research)
      .map(e => ({ revision: e.revision, date: e.date, public_summary: e.public_summary, tags: e.tags, research: e.research, score: keys.filter(k => canonical(e).toLowerCase().includes(k)).length }))
      .filter(e => (revision === undefined || e.revision === revision) && (!keys.length || e.score > 0))
      .sort((a, b) => b.score - a.score || b.revision - a.revision).slice(0, limit);
  } finally { db.close(); }
}
function roll(id, label) {
  if (!label?.trim()) fail('A stable roll label is required');
  const db = open(id);
  try {
    const rev = latest(db).revision;
    const h = hash(canonical([meta(db, 'seed'), rev, label]));
    const value = Number.parseInt(h.slice(0, 12), 16) / 2 ** 48;
    return { revision: rev, label, value, d100: Math.floor(value * 100) + 1 };
  } finally { db.close(); }
}
function verify(id) {
  const db = open(id);
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') fail('SQLite integrity check failed');
    const rows = db.prepare('SELECT * FROM turns ORDER BY revision').all();
    if (!rows.length) fail('No turns');
    const scenario = parse(meta(db, 'scenario')), seed = meta(db, 'seed');
    if (meta(db, 'schema') !== '1') fail('Unsupported schema');
    let prev = zeroHash, lastDate = scenario.start_date, permanent;
    for (const [i, r] of rows.entries()) {
      const state = parse(r.state_json), event = parse(r.event_json);
      validateState(state); checkedEvent(event, state);
      if (r.revision !== i || r.prev_hash !== prev || r.date < lastDate || r.date !== state.date || (i === 0 && r.date !== scenario.start_date)) fail(`Chain or time validation failed at revision ${i}`);
      if (i === 0) permanent = canonical(state.player.gpt);
      if (canonical(state.player.gpt) !== permanent) fail(`GPT ability altered at revision ${i}`);
      const h = digest(scenario, seed, i, r.date, state, event, prev);
      if (h !== r.hash) fail(`Hash mismatch at revision ${i}`);
      prev = h; lastDate = r.date;
    }
    return { ok: true, save: id, turns: rows.length, revision: rows.length - 1, date: lastDate, hash: prev };
  } finally { db.close(); }
}

export { init, commit, quickSave, resume, context, agenda, list, recall, research, roll, verify, sync };

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [cmd, id, ...rest] = process.argv.slice(2);
    let result;
    switch (cmd) {
      case 'init': result = init(id, rest[0]); break;
      case 'commit': result = commit(id, rest[0]); break;
      case 'save': {
        if (rest.length !== 1 || !/^\d+$/.test(rest[0]) || !Number.isSafeInteger(Number(rest[0]))) fail('Usage: JSON | node engine/life.mjs save <save> <expected_revision>');
        result = quickSave(id, Number(rest[0]), JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''))); break;
      }
      case 'resume': result = id?.startsWith('--') ? resume(undefined, [id, ...rest]) : resume(id, rest); break;
      case 'context': result = context(id, rest); break;
      case 'agenda': result = agenda(id, rest); break;
      case 'list': result = list(); break;
      case 'recall': result = recall(id, rest); break;
      case 'research': result = research(id, rest); break;
      case 'roll': result = roll(id, rest.join(' ')); break;
      case 'verify': result = verify(id); break;
      case 'sync': result = sync(id, rest.includes('--gm')); break;
      default: fail('Usage: life.mjs list | resume [save] | init/context/agenda/commit/save/recall/research/roll/verify/sync <save> [args]');
    }
    console.log(JSON.stringify(result, null, result?.format === 'resume_brief_v2' ? 0 : 2));
  } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1; }
}
