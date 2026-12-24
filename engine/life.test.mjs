import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { RESUME_CHAR_BUDGET } from './resume.mjs';

const base = mkdtempSync(join(tmpdir(), 'life-restart-test-'));
process.env.LIFE_SAVE_DIR = base;
const e = await import('./life.mjs');
const config = fileURLToPath(new URL('../scenarios/example.json', import.meta.url));
const makeInput = (obj, file = 'turn.json') => {
  const p = join(base, file); writeFileSync(p, JSON.stringify(obj), 'utf8'); return p;
};
test('longitudinal save, recall, stable rolls, validation and protection', () => {
  assert.equal(e.init('test', config).revision, 0);
  assert.throws(() => e.init('test', config));
  assert.equal(e.list()[0].revision, 0);
  assert.equal(e.resume().save, 'test');
  assert.deepEqual(e.roll('test', 'stable'), e.roll('test', 'stable'));
  const turn = { expected_revision: 0, date: '2015-09-02', changes: {
    player: { location: '����' }, characters: { teacher: { name: '����ʦ', role: '��ʦ', known_to_player: true } }
  }, event: { importance: 'everyday', public_summary: '��������ʦ��Լ�����ܼ���', gm_notes: '��δȷ��ʱ��', tags: ['Լ��'], character_ids: ['teacher'] } };
  assert.equal(e.commit('test', makeInput(turn)).revision, 1);
  assert.throws(() => e.commit('test', makeInput(turn)), /conflict/);
  assert.equal(e.context('test').state.characters.teacher.name, '����ʦ');
  assert.equal(e.context('test').calculated_age.years, 25);
  assert.equal(e.recall('test', ['teacher', 'Լ��'])[0].revision, 1);
  const back = { ...turn, expected_revision: 1, date: '2015-08-31' };
  assert.throws(() => e.commit('test', makeInput(back)), /backward/);
  const cheat = { ...turn, expected_revision: 1, changes: { player: { gpt: { available: false } } } };
  assert.throws(() => e.commit('test', makeInput(cheat)), /Permanent GPT/);
  assert.equal(e.verify('test').ok, true);
  const db = new DatabaseSync(join(base, 'test.sqlite'));
  db.prepare('UPDATE turns SET event_json=? WHERE revision=1').run(JSON.stringify({ ...turn.event, public_summary: '�۸�' }));
  db.close();
  assert.throws(() => e.verify('test'), /Hash mismatch/);
});

test('major turn requires a dated, auditable research dossier', () => {
  e.init('research_test', config);
  const baseTurn = { expected_revision: 0, date: '2015-09-03', changes: {}, event: { public_summary: '�ش��о������¼�', gm_notes: '�������ݣ�������Ϸ����', tags: ['��ѧ'], character_ids: [] } };
  assert.throws(() => e.commit('research_test', makeInput(baseTurn, 'research.json')), /importance/);
  baseTurn.event.importance = 'major';
  assert.throws(() => e.commit('research_test', makeInput(baseTurn, 'research.json')), /research dossier/);
  const dossier = {
    as_of: '2015-09-03', status: 'partial', questions: ['����ʱ���ƶ�'], queries: ['���Բ�ѯ'],
    sources: [{ id: 's1', title: '�������ϣ��鹹�����ں˲��ԣ�', url: 'https://example.org/test', published_at: '2015-07', temporal_role: 'contemporary', relevance: '�������ü��' }],
    facts: [{ claim: '������ʵ��������ʷ����', source_ids: ['s1'] }],
    inferences: [{ claim: '�����ƶ�', basis: '��������', confidence: 'medium' }],
    unknowns: ['����δ֪��'],
    reactions: [{ actor: '���Խ�ɫ', knowledge: '�����ļ�', channel: '��������', timing: '�յ���', response: '���Է�Ӧ', confidence: 'low' }]
  };
  baseTurn.event.research = dossier;
  const mismatch = structuredClone(baseTurn); mismatch.event.research.as_of = '2015-01-01';
  assert.throws(() => e.commit('research_test', makeInput(mismatch, 'research.json')), /as_of/);
  const future = structuredClone(baseTurn); future.event.research.sources[0].published_at = '2018-09-26';
  assert.throws(() => e.commit('research_test', makeInput(future, 'research.json')), /future publication/);
  const invalidRef = structuredClone(baseTurn); invalidRef.event.research.facts[0].source_ids = ['missing'];
  assert.throws(() => e.commit('research_test', makeInput(invalidRef, 'research.json')), /Unknown fact source/);
  assert.equal(e.commit('research_test', makeInput(baseTurn, 'research.json')).revision, 1);
  assert.equal(e.research('research_test', ['��ѧ'])[0].research.reactions[0].actor, '���Խ�ɫ');
  assert.equal(e.resume('research_test').recent_events.at(-1).research_available, true);
  assert.equal(e.resume('research_test').recent_events.at(-1).research, undefined);
  assert.equal(e.context('research_test').recent_events.at(-1).research.status, 'partial');
  assert.equal(e.verify('research_test').ok, true);
});

test('quick resume and stdin save retain strict transactional checks', () => {
  e.init('quick_test', config);
  assert.equal(e.resume().selection_required, true);
  assert.equal(e.resume('quick_test').revision, 0);
  const enginePath = fileURLToPath(new URL('./life.mjs', import.meta.url));
  const payload = { importance: 'everyday', public_summary: '��ʶ��ͬѧ����̸Ƭ�̡�', changes: {
    characters: { peer: { name: '����ͬѧ', role: 'ͬѧ', known_to_player: true } }
  } };
  const result = spawnSync(process.execPath, [enginePath, 'save', 'quick_test', '0'], { input: JSON.stringify(payload), encoding: 'utf8', env: process.env });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { save: 'quick_test', revision: 1, date: '2015-09-01', view_status: 'updated' });
  assert.equal(e.resume('quick_test').state.characters.peer.name, '����ͬѧ');
  assert.deepEqual(e.context('quick_test').recent_events.at(-1).character_ids, ['peer']);
  assert.throws(() => e.quickSave('quick_test', 0, payload), /conflict/);
  assert.throws(() => e.quickSave('quick_test', 1, { ...payload, importance: 'major' }), /research dossier/);
  assert.throws(() => e.quickSave('quick_test', 1, { public_summary: 'ȱ�ٷ���' }), /importance/);
  assert.throws(() => e.quickSave('quick_test', 1, { ...payload, date: '2015-08-31' }), /backward/);
  assert.throws(() => e.quickSave('quick_test', 1, { ...payload, changes: { player: { gpt: { available: false } } } }), /Permanent GPT/);
  assert.equal(e.quickSave('quick_test', 1, { importance: 'everyday', public_summary: '�ڶ��쵽�ˡ�', date: '2015-09-02' }).revision, 2);
  assert.equal(JSON.parse(readFileSync(join(base, 'quick_test', '��ǰ״̬.json'), 'utf8')).revision, 2);
  assert.equal(e.verify('quick_test').ok, true);
});

test('bounded resume preserves authoritative archives and supports targeted recovery', () => {
  e.init('bounded_test', config);
  const longText = '������ʷϸ��'.repeat(4000);
  const characters = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`person_${i}`, {
    name: `ͬѧ${i}`, role: 'ͬѧ', known_to_player: true,
    public: { description: longText }, internal: { knowledge: [longText] }
  }]));
  e.quickSave('bounded_test', 0, { importance: 'everyday', public_summary: longText + 'ĩβ��ʵ', resume_summary: '��ͬѧԼ�����ܼ��档',
    gm_notes: 'Ļ�󵵰�' + longText, character_ids: ['person_0'], tags: ['Լ��'], changes: {
      characters, player: { possessions: { diary: { description: longText } } },
      pending: { completed: { status: '�����', description: longText }, open: { status: '������', description: '�������' } }
    } });
  const result = e.resume('bounded_test');
  assert.equal(result.format, 'resume_brief_v2');
  assert.ok([...JSON.stringify(result)].length <= RESUME_CHAR_BUDGET);
  assert.equal(result.revision, 1);
  assert.equal(result.recent_events.at(-1).public_summary, '��ͬѧԼ�����ܼ��档');
  assert.ok(result.recent_events.at(-1).excerpt);
  assert.equal(result.state.pending.completed, undefined);
  assert.equal(result.state.pending.open.description, '�������');
  assert.ok(result.omitted.archived_pending >= 1);
  const person = e.context('bounded_test', ['--character', 'ͬѧ0']);
  assert.deepEqual(Object.keys(person.state.characters), ['person_0']);
  assert.equal(person.state.characters.person_0.internal.knowledge[0], longText);
  assert.equal(e.context('bounded_test', ['--section', 'player.possessions']).sections['player.possessions'].diary.description, longText);
  assert.equal(e.context('bounded_test', ['--section', 'pending.completed']).sections['pending.completed'].description, longText);
  assert.equal(e.context('bounded_test', ['--index']).characters.person_39.name, 'ͬѧ39');
  assert.equal(e.context('bounded_test', ['--event', '1']).events[0].public_summary, longText + 'ĩβ��ʵ');
  assert.equal(e.recall('bounded_test', ['ĩβ��ʵ'])[0].public_summary, '��ͬѧԼ�����ܼ��档');
  assert.equal(e.recall('bounded_test', ['--revision', '1', '--full'])[0].gm_notes, 'Ļ�󵵰�' + longText);
  assert.throws(() => e.quickSave('bounded_test', 1, { importance: 'everyday', public_summary: '����', resume_summary: '��'.repeat(361) }), /resume_summary/);
  assert.equal(e.verify('bounded_test').revision, 1);
});

test('readable player views synchronize without leaking hidden information', () => {
  const genesis = e.init('view_test', config);
  assert.equal(genesis.view_status, 'updated');
  const dir = join(base, 'view_test');
  assert.ok(existsSync(join(dir, '�浵����.md')));
  assert.equal(JSON.parse(readFileSync(join(dir, '��ǰ״̬.json'), 'utf8')).revision, 0);
  const turn = { expected_revision: 0, date: '2015-09-02', changes: {
    player: { location: '��һ��ѧ¥' },
    world: { true_world: { unseen_events: ['���ɹ������¼�'] } },
    characters: { teacher: { name: '����ʦ', role: '��ʦ', known_to_player: true, public: { subject: '��ѧ' }, private_goal: '���ɹ����Ľ�ʦĿ��' }, hidden: { name: 'δ��������', role: 'δ֪' } },
    pending: { task: { description: '���ܼ���ʦ', visibility: 'public' }, secret: { description: '���ɹ����Ĵ���' } }
  }, event: { importance: 'everyday', public_summary: '�ڵ�һ��ѧ¥��ʶ����ʦ', gm_notes: '���ɹ�����Ļ���¼', tags: ['У԰'], character_ids: ['teacher'] } };
  const saved = e.commit('view_test', makeInput(turn, 'view.json'));
  assert.equal(saved.view_status, 'updated');
  const publicJSON = readFileSync(join(dir, '��ǰ״̬.json'), 'utf8');
  assert.equal(JSON.parse(publicJSON).revision, 1);
  assert.match(publicJSON, /����ʦ/);
  assert.match(publicJSON, /���ܼ���ʦ/);
  assert.doesNotMatch(publicJSON, /���ɹ���|δ��������/);
  assert.match(readFileSync(join(dir, '����ʱ����.md'), 'utf8'), /��һ��ѧ¥��ʶ����ʦ/);
  assert.match(readFileSync(join(dir, '��ҵ���.md'), 'utf8'), /��һ��ѧ¥/);
  assert.ok(!existsSync(join(dir, 'Ļ������_����͸.json')));
  assert.equal(e.sync('view_test', true).revision, 1);
  assert.match(readFileSync(join(dir, 'Ļ������_����͸.json'), 'utf8'), /���ɹ����Ľ�ʦĿ��/);
  assert.equal(e.verify('view_test').ok, true);
});

test('structured agenda prioritizes deadlines, respects visibility, and blocks silent date jumps', () => {
  e.init('agenda_test', config);
  const turn = { importance: 'everyday', public_summary: '��¼��֪�ճ̡�' };
  const item = (date, description, known_to_player = true, remind_days_before = 3) => ({
    due_date: date, description, known_to_player, remind_days_before, schedule_status: 'scheduled', status: '������'
  });
  assert.throws(() => e.quickSave('agenda_test', 0, { ...turn, changes: { pending: { invalid: item('2015-02-30', '��Ч����') } } }), /due_date/);
  assert.throws(() => e.quickSave('agenda_test', 0, { ...turn, changes: { pending: { invalid: item('2015-09-05', '��Ч��ǰ����', true, -1) } } }), /remind_days_before/);
  assert.throws(() => e.quickSave('agenda_test', 0, { ...turn, changes: { pending: { invalid: { ...item('2015-09-05', '��Ч״̬'), schedule_status: 'finished' } } } }), /schedule_status/);
  const saved = e.quickSave('agenda_test', 0, { ...turn, changes: { pending: {
    legacy: { date: '2015-09-01', description: '�������ڲ��ǵ�������', known_to_player: true },
    meeting: item('2015-09-02', '����ʦ'),
    secret: item('2015-09-03', 'δ������Ļ���ճ�', false),
    movie: item('2015-09-10', '��Ӱ��ӳ', true, 5),
    far: item('2015-10-15', 'Զ�ڻ', true, 7)
  } } });
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.agenda.events.map(x => x.id), ['meeting', 'secret', 'movie']);
  assert.equal(saved.agenda.events[0].phase, 'reminder');
  assert.equal(saved.agenda.events[0].reminder_date, '2015-08-30');
  assert.equal(saved.agenda.later_count, 1);
  assert.equal(e.resume('agenda_test').agenda.events[0].id, 'meeting');
  assert.equal(e.context('agenda_test', ['--index']).pending.meeting.due_date, '2015-09-02');
  const extended = e.agenda('agenda_test', ['--through', '2015-10-08']);
  assert.ok(extended.events.some(x => x.id === 'far' && x.reminder_date === '2015-10-08'));
  assert.throws(() => e.agenda('agenda_test', ['--through', '2015-08-31']), /current date/);
  const publicView = JSON.parse(readFileSync(join(base, 'agenda_test', '��ǰ״̬.json'), 'utf8'));
  assert.deepEqual(publicView.agenda.events.map(x => x.id), ['meeting', 'movie']);
  assert.doesNotMatch(JSON.stringify(publicView), /δ������Ļ���ճ�/);
  assert.match(readFileSync(join(base, 'agenda_test', '�浵����.md'), 'utf8'), /����ʦ/);
  assert.throws(() => e.quickSave('agenda_test', 1, { ...turn, date: '2015-09-04' }), /Unresolved scheduled event\(s\) crossed: meeting/);
  assert.equal(e.resume('agenda_test').revision, 1);
  const due = e.quickSave('agenda_test', 1, { ...turn, date: '2015-09-02' });
  assert.equal(due.agenda.events[0].phase, 'due');
  const advance = e.quickSave('agenda_test', 2, { ...turn, date: '2015-09-04', changes: { pending: {
    meeting: { schedule_status: 'completed', status: '�Ѽ���ʦ' },
    secret: { due_date: '2015-09-07' }
  } } });
  assert.equal(advance.revision, 3);
  assert.deepEqual(advance.agenda.events.map(x => x.id), ['secret', 'movie']);
  assert.equal(advance.agenda.events[0].phase, 'reminder');
  assert.equal(e.context('agenda_test', ['--section', 'pending.meeting']).sections['pending.meeting'].schedule_status, 'completed');
  assert.equal(e.verify('agenda_test').ok, true);
});

test('agenda preview stays bounded and reports excess entries; past-due records remain visible', () => {
  e.init('agenda_bounded', config);
  const pending = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`deadline_${String(i).padStart(2, '0')}`, {
    due_date: '2015-08-31', schedule_status: 'scheduled', remind_days_before: 1,
    description: '�ܳ�������'.repeat(300), known_to_player: true
  }]));
  e.quickSave('agenda_bounded', 0, { importance: 'everyday', public_summary: '���Ǵ������ճ̡�', changes: { pending } });
  const result = e.resume('agenda_bounded');
  assert.ok(result.agenda.omitted > 0);
  assert.equal(result.agenda.events[0].phase, 'overdue');
  assert.ok([...JSON.stringify(result)].length <= RESUME_CHAR_BUDGET);
  assert.equal(e.agenda('agenda_bounded').events.length, 18);
  // Previously overdue entries do not deadlock the game, but remain on the agenda.
  const next = e.quickSave('agenda_bounded', 1, { importance: 'everyday', public_summary: '�ڶ��졣', date: '2015-09-02' });
  assert.equal(next.agenda.events[0].phase, 'overdue');
  assert.equal(e.verify('agenda_bounded').ok, true);
});
