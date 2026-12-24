import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAgenda } from './schedule.mjs';

const fields = {
  title: '�浵����', difficulty: '��ʵ�Ѷ�', historical_baseline: '��ʷ����', start_date: '��ʼ����',
  player_start: '��ʼ����', family_focus: '��ͥ���ڸ�', gpt_access: 'GPT ����', name: '����',
  birth_date: '��������', age_at_start: '��ʼ����', age_is_estimate: '��ʼ����Ϊ����ֵ', education: '�����׶�',
  location: 'λ��', health: '����', finances: '�ʲ��Ͳ���', cash_cny: '�ֽ������Ԫ��', assets: '�ʲ�',
  liabilities: '��ծ', retained_memories: '��������', gpt: '���� GPT', available: '����', exclusive: '��ռ',
  interface: '���ʷ�ʽ', token_limit: 'Token ����', cost: 'ʹ�óɱ�', network_required: '��Ҫ����',
  device_required: '��Ҫ�豸', country: '����', city: '����', school: 'ѧУ', time_of_day: 'ʱ��',
  role: '����', known_to_player: '�����֪', public: '��֪��Ϣ', status: '״̬', description: '����',
  skill: '����', skills: '����', occupation: 'ְҵ', goals: 'Ŀ��', notes: '��ע', date: '����',
  amount: '���', currency: '����', reason: 'ԭ��', visibility: '�ɼ���', due_date: '�ƻ����� / ��ֹ����',
  schedule_status: '�ճ�״̬', remind_days_before: '��ǰ��������'
};
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const label = k => fields[k] || k;
const text = v => String(v).replace(/\r?\n/g, ' ').replace(/[<>]/g, '').replace(/\*/g, '\\*').replace(/`/g, '\\`');
const scalar = (v, k) => v === null ? (k === 'token_limit' ? '���ޣ�ģ���趨��' : '��δ�趨') : typeof v === 'boolean' ? (v ? '��' : '��') : text(v);
function render(value, indent = 0) {
  const pad = '  '.repeat(indent), lines = [];
  if (!object(value) || !Object.keys(value).length) return [`${pad}- ����`];
  for (const [k, v] of Object.entries(value)) {
    if (object(v)) {
      lines.push(`${pad}- **${text(label(k))}**`, ...render(v, indent + 1));
    } else if (Array.isArray(v)) {
      if (!v.length) lines.push(`${pad}- ${text(label(k))}������`);
      else {
        lines.push(`${pad}- **${text(label(k))}**`);
        for (const item of v) {
          if (object(item)) lines.push(`${pad}  -`, ...render(item, indent + 2));
          else lines.push(`${pad}  - ${scalar(item, k)}`);
        }
      }
    } else lines.push(`${pad}- **${text(label(k))}**��${scalar(v, k)}`);
  }
  return lines;
}
function atomicWrite(dir, name, data) {
  const target = join(dir, name);
  const temp = join(dir, `.${name}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    writeFileSync(temp, data, { encoding: 'utf8', flag: 'wx' });
    renameSync(temp, target);
  } finally { if (existsSync(temp)) unlinkSync(temp); }
}
const mark = data => `> �Զ����� �� �浵 ${data.id} �� �� ${data.revision} �� �� ${data.state.date}��ֻ����ͼ���ֶ��޸Ĳ���д����Ϸ��`;
const json = value => JSON.stringify(value, null, 2) + '\n';
const visible = v => object(v) && (v.known_to_player === true || v.visibility === 'public');

function publicData({ id, revision, scenario, state, age, events }) {
  const characters = {};
  for (const [key, c] of Object.entries(state.characters)) {
    if (!visible(c)) continue;
    characters[key] = { name: c.name ?? null, role: c.role ?? null, ...(object(c.public) ? { public: c.public } : {}) };
  }
  const pending = Object.fromEntries(Object.entries(state.pending).filter(([, v]) => visible(v)));
  return {
    format: 'player_view_v1', save_id: id, revision, date: state.date,
    scenario, age, player: state.player, world: state.world.public,
    characters, pending, agenda: buildAgenda(pending, state.date),
    ledger: state.ledger.filter(visible),
    events: events.map(e => ({ revision: e.revision, date: e.date, summary: e.public_summary }))
  };
}

export function writePublicViews(dir, data) {
  const { state, scenario, age, events } = data;
  const view = publicData(data);
  mkdirSync(dir, { recursive: true });
  const caption = mark(data);
  const ageText = `${age.estimate ? 'Լ ' : ''}${age.years} ��`;
  const last = events.at(-1);
  const agendaLabels = { overdue: '�ѹ��ڴ�����', due: '����', reminder: '�ٽ�����', upcoming: '��������' };
  const overview = [
    `# ${text(scenario.title || '�ڶ�������')}���浵����`, '', caption, '',
    '## ��ǰ����', '',
    `- **ʱ��**��${state.date}`, `- **����**��${ageText}`, `- **�����׶�**��${scalar(state.player.education ?? null)}`,
    `- **�ص�**��${scalar(state.player.location ?? null)}`, `- **���ֽ�չ**��${text(last?.public_summary || '����')}`, '',
    '## �鿴����', '',
    '- [�����趨.md](�����趨.md) �� ������ʽ���Ѷȡ�GPT ���������ڹ���',
    '- [��ҵ���.md](��ҵ���.md) �� ����״̬����Դ��δ�������',
    '- [���ﵵ��.md](���ﵵ��.md) �� ������ʶ���������֪��Ϣ',
    '- [����ʱ����.md](����ʱ����.md) �� ÿһ���Ѿ������Ĺ����¼�',
    '- [��ǰ״̬.json](��ǰ״̬.json) �� �����ı��༭���ɶ��Ľṹ����Ҵ浵', '',
    '## ������֪�ճ�', '',
    ...(view.agenda.events.length ? view.agenda.events.map(item => `- **${item.due_date} �� ${agendaLabels[item.phase]}**��${text(item.description || item.status || item.id)}`) : ['- �����ճ����޽ṹ�����š�']), '',
    '������ṩ�����֪����Ϣ������ʾ NPC ˽�¶�������δ�������¼���Ļ���ж����о����ݡ�SQLite ��Ȼ��ΨһȨ���浵��'
  ].join('\n') + '\n';
  const settings = ['# �����趨', '', caption, '', '## ��ʼ�龰', '', ...render(scenario), '', '## ��ǰ���繫������', '', ...render(view.world), '', '## ��Ϸ����', '', '- [AGENTS.md](../../AGENTS.md) �� ģ�������й���', '- [��ʵ�����о����](../../rules/research.md) �� �ش��¼��о�����ᷴӦ', '', 'ע�⣺�ѽ�������ʽ�����趨�����ݿ��ȡ����Ҫͨ���༭���ļ��ı�浵��'].join('\n') + '\n';
  const profile = ['# ��ҵ���', '', caption, '', '## ��ǰ״̬', '', `- **��ǰ����**��${ageText}`, ...render(view.player), '', '## ��֪�����Լ��', '', ...render(view.pending), '', '## ��֪�����¼', '', ...(view.ledger.length ? render({ records: view.ledger }) : ['- ����']), ''].join('\n');
  const people = ['# ���ﵵ��', '', caption, '', `����ʶ���${Object.keys(view.characters).length} �ˡ�`, ''];
  for (const [id, person] of Object.entries(view.characters)) people.push(`## ${scalar(person.name)}��${text(id)}��`, '', ...render(person), '');
  if (!Object.keys(view.characters).length) people.push('��δ��ʶ�κ��ѽ������', '');
  const timeline = ['# ����ʱ����', '', caption, '', `��¼ ${events.length} ���ѹ����¼���`, ''];
  let currentYear = '', currentDate = '';
  for (const e of view.events) {
    const year = e.date.slice(0, 4);
    if (year !== currentYear) { timeline.push(`## ${year} ��`, ''); currentYear = year; currentDate = ''; }
    if (e.date !== currentDate) { timeline.push(`### ${e.date}`, ''); currentDate = e.date; }
    timeline.push(`- ${text(e.summary)}`);
  }
  timeline.push('');
  // Overview and JSON are published last; each file carries its own revision if a write is interrupted.
  for (const [name, value] of [['�����趨.md', settings], ['��ҵ���.md', profile], ['���ﵵ��.md', people.join('\n')], ['����ʱ����.md', timeline.join('\n')], ['��ǰ״̬.json', json(view)], ['�浵����.md', overview]]) atomicWrite(dir, name, value);
  return { path: dir, revision: data.revision, files: ['�浵����.md', '�����趨.md', '��ҵ���.md', '���ﵵ��.md', '����ʱ����.md', '��ǰ״̬.json'] };
}

export function writeGMView(dir, data) {
  mkdirSync(dir, { recursive: true });
  const name = 'Ļ������_����͸.json';
  atomicWrite(dir, name, json({ warning: '������Ļ��״̬���¼��о��������ƻ������У��������ԣ����ǿɻָ����ݿ⡣�ֶ��������������ָ��¡�', save_id: data.id, revision: data.revision, scenario: data.scenario, state: data.state, events: data.events }));
  return join(dir, name);
}
