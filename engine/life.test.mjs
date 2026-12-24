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
    player: { location: '教室' }, characters: { teacher: { name: '陈老师', role: '教师', known_to_player: true } }
  }, event: { importance: 'everyday', public_summary: '见到陈老师并约定下周见面', gm_notes: '尚未确定时间', tags: ['约定'], character_ids: ['teacher'] } };
  assert.equal(e.commit('test', makeInput(turn)).revision, 1);
  assert.throws(() => e.commit('test', makeInput(turn)), /conflict/);
  assert.equal(e.context('test').state.characters.teacher.name, '陈老师');
  assert.equal(e.context('test').calculated_age.years, 25);
  assert.equal(e.recall('test', ['teacher', '约定'])[0].revision, 1);
  const back = { ...turn, expected_revision: 1, date: '2015-08-31' };
  assert.throws(() => e.commit('test', makeInput(back)), /backward/);
  const cheat = { ...turn, expected_revision: 1, changes: { player: { gpt: { available: false } } } };
  assert.throws(() => e.commit('test', makeInput(cheat)), /Permanent GPT/);
  assert.equal(e.verify('test').ok, true);
  const db = new DatabaseSync(join(base, 'test.sqlite'));
  db.prepare('UPDATE turns SET event_json=? WHERE revision=1').run(JSON.stringify({ ...turn.event, public_summary: '篡改' }));
  db.close();
  assert.throws(() => e.verify('test'), /Hash mismatch/);
});

test('major turn requires a dated, auditable research dossier', () => {
  e.init('research_test', config);
  const baseTurn = { expected_revision: 0, date: '2015-09-03', changes: {}, event: { public_summary: '重大研究测试事件', gm_notes: '测试数据，不是游戏剧情', tags: ['数学'], character_ids: [] } };
  assert.throws(() => e.commit('research_test', makeInput(baseTurn, 'research.json')), /importance/);
  baseTurn.event.importance = 'major';
  assert.throws(() => e.commit('research_test', makeInput(baseTurn, 'research.json')), /research dossier/);
  const dossier = {
    as_of: '2015-09-03', status: 'partial', questions: ['测试时期制度'], queries: ['测试查询'],
    sources: [{ id: 's1', title: '测试资料（虚构，仅内核测试）', url: 'https://example.org/test', published_at: '2015-07', temporal_role: 'contemporary', relevance: '测试引用检查' }],
    facts: [{ claim: '测试事实，不是历史陈述', source_ids: ['s1'] }],
    inferences: [{ claim: '测试推断', basis: '测试依据', confidence: 'medium' }],
    unknowns: ['测试未知项'],
    reactions: [{ actor: '测试角色', knowledge: '看到文件', channel: '测试渠道', timing: '收到后', response: '测试反应', confidence: 'low' }]
  };
  baseTurn.event.research = dossier;
  const mismatch = structuredClone(baseTurn); mismatch.event.research.as_of = '2015-01-01';
  assert.throws(() => e.commit('research_test', makeInput(mismatch, 'research.json')), /as_of/);
  const future = structuredClone(baseTurn); future.event.research.sources[0].published_at = '2018-09-26';
  assert.throws(() => e.commit('research_test', makeInput(future, 'research.json')), /future publication/);
  const invalidRef = structuredClone(baseTurn); invalidRef.event.research.facts[0].source_ids = ['missing'];
  assert.throws(() => e.commit('research_test', makeInput(invalidRef, 'research.json')), /Unknown fact source/);
  assert.equal(e.commit('research_test', makeInput(baseTurn, 'research.json')).revision, 1);
  assert.equal(e.research('research_test', ['数学'])[0].research.reactions[0].actor, '测试角色');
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
  const payload = { importance: 'everyday', public_summary: '认识新同学，交谈片刻。', changes: {
    characters: { peer: { name: '测试同学', role: '同学', known_to_player: true } }
  } };
  const result = spawnSync(process.execPath, [enginePath, 'save', 'quick_test', '0'], { input: JSON.stringify(payload), encoding: 'utf8', env: process.env });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { save: 'quick_test', revision: 1, date: '2015-09-01', view_status: 'updated' });
  assert.equal(e.resume('quick_test').state.characters.peer.name, '测试同学');
  assert.deepEqual(e.context('quick_test').recent_events.at(-1).character_ids, ['peer']);
  assert.throws(() => e.quickSave('quick_test', 0, payload), /conflict/);
  assert.throws(() => e.quickSave('quick_test', 1, { ...payload, importance: 'major' }), /research dossier/);
  assert.throws(() => e.quickSave('quick_test', 1, { public_summary: '缺少分类' }), /importance/);
  assert.throws(() => e.quickSave('quick_test', 1, { ...payload, date: '2015-08-31' }), /backward/);
  assert.throws(() => e.quickSave('quick_test', 1, { ...payload, changes: { player: { gpt: { available: false } } } }), /Permanent GPT/);
  assert.equal(e.quickSave('quick_test', 1, { importance: 'everyday', public_summary: '第二天到了。', date: '2015-09-02' }).revision, 2);
  assert.equal(JSON.parse(readFileSync(join(base, 'quick_test', '当前状态.json'), 'utf8')).revision, 2);
  assert.equal(e.verify('quick_test').ok, true);
});

test('bounded resume preserves authoritative archives and supports targeted recovery', () => {
  e.init('bounded_test', config);
  const longText = '完整历史细节'.repeat(4000);
  const characters = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`person_${i}`, {
    name: `同学${i}`, role: '同学', known_to_player: true,
    public: { description: longText }, internal: { knowledge: [longText] }
  }]));
  e.quickSave('bounded_test', 0, { importance: 'everyday', public_summary: longText + '末尾事实', resume_summary: '与同学约定下周见面。',
    gm_notes: '幕后档案' + longText, character_ids: ['person_0'], tags: ['约定'], changes: {
      characters, player: { possessions: { diary: { description: longText } } },
      pending: { completed: { status: '已完成', description: longText }, open: { status: '待处理', description: '明天继续' } }
    } });
  const result = e.resume('bounded_test');
  assert.equal(result.format, 'resume_brief_v2');
  assert.ok([...JSON.stringify(result)].length <= RESUME_CHAR_BUDGET);
  assert.equal(result.revision, 1);
  assert.equal(result.recent_events.at(-1).public_summary, '与同学约定下周见面。');
  assert.ok(result.recent_events.at(-1).excerpt);
  assert.equal(result.state.pending.completed, undefined);
  assert.equal(result.state.pending.open.description, '明天继续');
  assert.ok(result.omitted.archived_pending >= 1);
  const person = e.context('bounded_test', ['--character', '同学0']);
  assert.deepEqual(Object.keys(person.state.characters), ['person_0']);
  assert.equal(person.state.characters.person_0.internal.knowledge[0], longText);
  assert.equal(e.context('bounded_test', ['--section', 'player.possessions']).sections['player.possessions'].diary.description, longText);
  assert.equal(e.context('bounded_test', ['--section', 'pending.completed']).sections['pending.completed'].description, longText);
  assert.equal(e.context('bounded_test', ['--index']).characters.person_39.name, '同学39');
  assert.equal(e.context('bounded_test', ['--event', '1']).events[0].public_summary, longText + '末尾事实');
  assert.equal(e.recall('bounded_test', ['末尾事实'])[0].public_summary, '与同学约定下周见面。');
  assert.equal(e.recall('bounded_test', ['--revision', '1', '--full'])[0].gm_notes, '幕后档案' + longText);
  assert.throws(() => e.quickSave('bounded_test', 1, { importance: 'everyday', public_summary: '测试', resume_summary: '超'.repeat(361) }), /resume_summary/);
  assert.equal(e.verify('bounded_test').revision, 1);
});

test('readable player views synchronize without leaking hidden information', () => {
  const genesis = e.init('view_test', config);
  assert.equal(genesis.view_status, 'updated');
  const dir = join(base, 'view_test');
  assert.ok(existsSync(join(dir, '存档概览.md')));
  assert.equal(JSON.parse(readFileSync(join(dir, '当前状态.json'), 'utf8')).revision, 0);
  const turn = { expected_revision: 0, date: '2015-09-02', changes: {
    player: { location: '第一教学楼' },
    world: { true_world: { unseen_events: ['不可公开的事件'] } },
    characters: { teacher: { name: '李老师', role: '教师', known_to_player: true, public: { subject: '数学' }, private_goal: '不可公开的教师目标' }, hidden: { name: '未出场的人', role: '未知' } },
    pending: { task: { description: '下周见老师', visibility: 'public' }, secret: { description: '不可公开的待办' } }
  }, event: { importance: 'everyday', public_summary: '在第一教学楼认识李老师', gm_notes: '不可公开的幕后记录', tags: ['校园'], character_ids: ['teacher'] } };
  const saved = e.commit('view_test', makeInput(turn, 'view.json'));
  assert.equal(saved.view_status, 'updated');
  const publicJSON = readFileSync(join(dir, '当前状态.json'), 'utf8');
  assert.equal(JSON.parse(publicJSON).revision, 1);
  assert.match(publicJSON, /李老师/);
  assert.match(publicJSON, /下周见老师/);
  assert.doesNotMatch(publicJSON, /不可公开|未出场的人/);
  assert.match(readFileSync(join(dir, '人生时间线.md'), 'utf8'), /第一教学楼认识李老师/);
  assert.match(readFileSync(join(dir, '玩家档案.md'), 'utf8'), /第一教学楼/);
  assert.ok(!existsSync(join(dir, '幕后资料_含剧透.json')));
  assert.equal(e.sync('view_test', true).revision, 1);
  assert.match(readFileSync(join(dir, '幕后资料_含剧透.json'), 'utf8'), /不可公开的教师目标/);
  assert.equal(e.verify('view_test').ok, true);
});

test('structured agenda prioritizes deadlines, respects visibility, and blocks silent date jumps', () => {
  e.init('agenda_test', config);
  const turn = { importance: 'everyday', public_summary: '记录已知日程。' };
  const item = (date, description, known_to_player = true, remind_days_before = 3) => ({
    due_date: date, description, known_to_player, remind_days_before, schedule_status: 'scheduled', status: '待处理'
  });
  assert.throws(() => e.quickSave('agenda_test', 0, { ...turn, changes: { pending: { invalid: item('2015-02-30', '无效日期') } } }), /due_date/);
  assert.throws(() => e.quickSave('agenda_test', 0, { ...turn, changes: { pending: { invalid: item('2015-09-05', '无效提前天数', true, -1) } } }), /remind_days_before/);
  assert.throws(() => e.quickSave('agenda_test', 0, { ...turn, changes: { pending: { invalid: { ...item('2015-09-05', '无效状态'), schedule_status: 'finished' } } } }), /schedule_status/);
  const saved = e.quickSave('agenda_test', 0, { ...turn, changes: { pending: {
    legacy: { date: '2015-09-01', description: '创建日期并非到期日期', known_to_player: true },
    meeting: item('2015-09-02', '见老师'),
    secret: item('2015-09-03', '未揭晓的幕后日程', false),
    movie: item('2015-09-10', '电影上映', true, 5),
    far: item('2015-10-15', '远期活动', true, 7)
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
  const publicView = JSON.parse(readFileSync(join(base, 'agenda_test', '当前状态.json'), 'utf8'));
  assert.deepEqual(publicView.agenda.events.map(x => x.id), ['meeting', 'movie']);
  assert.doesNotMatch(JSON.stringify(publicView), /未揭晓的幕后日程/);
  assert.match(readFileSync(join(base, 'agenda_test', '存档概览.md'), 'utf8'), /见老师/);
  assert.throws(() => e.quickSave('agenda_test', 1, { ...turn, date: '2015-09-04' }), /Unresolved scheduled event\(s\) crossed: meeting/);
  assert.equal(e.resume('agenda_test').revision, 1);
  const due = e.quickSave('agenda_test', 1, { ...turn, date: '2015-09-02' });
  assert.equal(due.agenda.events[0].phase, 'due');
  const advance = e.quickSave('agenda_test', 2, { ...turn, date: '2015-09-04', changes: { pending: {
    meeting: { schedule_status: 'completed', status: '已见老师' },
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
    description: '很长的描述'.repeat(300), known_to_player: true
  }]));
  e.quickSave('agenda_bounded', 0, { importance: 'everyday', public_summary: '补记待处理日程。', changes: { pending } });
  const result = e.resume('agenda_bounded');
  assert.ok(result.agenda.omitted > 0);
  assert.equal(result.agenda.events[0].phase, 'overdue');
  assert.ok([...JSON.stringify(result)].length <= RESUME_CHAR_BUDGET);
  assert.equal(e.agenda('agenda_bounded').events.length, 18);
  // Previously overdue entries do not deadlock the game, but remain on the agenda.
  const next = e.quickSave('agenda_bounded', 1, { importance: 'everyday', public_summary: '第二天。', date: '2015-09-02' });
  assert.equal(next.agenda.events[0].phase, 'overdue');
  assert.equal(e.verify('agenda_bounded').ok, true);
});
