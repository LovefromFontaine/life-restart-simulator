import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAgenda } from './schedule.mjs';

const fields = {
  title: '存档名称', difficulty: '现实难度', historical_baseline: '历史基线', start_date: '起始日期',
  player_start: '初始身份', family_focus: '家庭存在感', gpt_access: 'GPT 能力', name: '姓名',
  birth_date: '出生日期', age_at_start: '初始年龄', age_is_estimate: '初始年龄为估计值', education: '教育阶段',
  location: '位置', health: '健康', finances: '资产和财务', cash_cny: '现金（人民币元）', assets: '资产',
  liabilities: '负债', retained_memories: '保留记忆', gpt: '脑内 GPT', available: '可用', exclusive: '独占',
  interface: '访问方式', token_limit: 'Token 上限', cost: '使用成本', network_required: '需要网络',
  device_required: '需要设备', country: '国家', city: '城市', school: '学校', time_of_day: '时段',
  role: '身份', known_to_player: '玩家已知', public: '已知信息', status: '状态', description: '描述',
  skill: '技能', skills: '技能', occupation: '职业', goals: '目标', notes: '备注', date: '日期',
  amount: '金额', currency: '币种', reason: '原因', visibility: '可见性', due_date: '计划日期 / 截止日期',
  schedule_status: '日程状态', remind_days_before: '提前提醒天数'
};
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const label = k => fields[k] || k;
const text = v => String(v).replace(/\r?\n/g, ' ').replace(/[<>]/g, '').replace(/\*/g, '\\*').replace(/`/g, '\\`');
const scalar = (v, k) => v === null ? (k === 'token_limit' ? '无限（模拟设定）' : '尚未设定') : typeof v === 'boolean' ? (v ? '是' : '否') : text(v);
function render(value, indent = 0) {
  const pad = '  '.repeat(indent), lines = [];
  if (!object(value) || !Object.keys(value).length) return [`${pad}- 暂无`];
  for (const [k, v] of Object.entries(value)) {
    if (object(v)) {
      lines.push(`${pad}- **${text(label(k))}**`, ...render(v, indent + 1));
    } else if (Array.isArray(v)) {
      if (!v.length) lines.push(`${pad}- ${text(label(k))}：暂无`);
      else {
        lines.push(`${pad}- **${text(label(k))}**`);
        for (const item of v) {
          if (object(item)) lines.push(`${pad}  -`, ...render(item, indent + 2));
          else lines.push(`${pad}  - ${scalar(item, k)}`);
        }
      }
    } else lines.push(`${pad}- **${text(label(k))}**：${scalar(v, k)}`);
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
const mark = data => `> 自动生成 · 存档 ${data.id} · 第 ${data.revision} 版 · ${data.state.date}。只读视图；手动修改不会写回游戏。`;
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
  const ageText = `${age.estimate ? '约 ' : ''}${age.years} 岁`;
  const last = events.at(-1);
  const agendaLabels = { overdue: '已过期待处理', due: '今日', reminder: '临近提醒', upcoming: '即将到来' };
  const overview = [
    `# ${text(scenario.title || '第二次人生')}｜存档概览`, '', caption, '',
    '## 当前人生', '',
    `- **时间**：${state.date}`, `- **年龄**：${ageText}`, `- **教育阶段**：${scalar(state.player.education ?? null)}`,
    `- **地点**：${scalar(state.player.location ?? null)}`, `- **本轮进展**：${text(last?.public_summary || '暂无')}`, '',
    '## 查看档案', '',
    '- [世界设定.md](世界设定.md) — 重生方式、难度、GPT 能力及长期规则',
    '- [玩家档案.md](玩家档案.md) — 个人状态、资源与未完成事项',
    '- [人物档案.md](人物档案.md) — 你已认识的人物和已知信息',
    '- [人生时间线.md](人生时间线.md) — 每一轮已经发生的公开事件',
    '- [当前状态.json](当前状态.json) — 正常文本编辑器可读的结构化玩家存档', '',
    '## 近期已知日程', '',
    ...(view.agenda.events.length ? view.agenda.events.map(item => `- **${item.due_date} · ${agendaLabels[item.phase]}**：${text(item.description || item.status || item.id)}`) : ['- 近日日程暂无结构化安排。']), '',
    '这里仅提供玩家已知的信息，不显示 NPC 私下动机、尚未揭晓的事件、幕后判定或研究推演。SQLite 仍然是唯一权威存档。'
  ].join('\n') + '\n';
  const settings = ['# 世界设定', '', caption, '', '## 初始情景', '', ...render(scenario), '', '## 当前世界公开背景', '', ...render(view.world), '', '## 游戏规则', '', '- [AGENTS.md](../../AGENTS.md) — 模拟器运行规则', '- [现实资料研究规程](../../rules/research.md) — 重大事件研究与社会反应', '', '注意：已建立的正式世界设定从数据库读取；不要通过编辑此文件改变存档。'].join('\n') + '\n';
  const profile = ['# 玩家档案', '', caption, '', '## 当前状态', '', `- **当前年龄**：${ageText}`, ...render(view.player), '', '## 已知待办和约定', '', ...render(view.pending), '', '## 已知财务记录', '', ...(view.ledger.length ? render({ records: view.ledger }) : ['- 暂无']), ''].join('\n');
  const people = ['# 人物档案', '', caption, '', `已认识人物：${Object.keys(view.characters).length} 人。`, ''];
  for (const [id, person] of Object.entries(view.characters)) people.push(`## ${scalar(person.name)}（${text(id)}）`, '', ...render(person), '');
  if (!Object.keys(view.characters).length) people.push('暂未认识任何已建档人物。', '');
  const timeline = ['# 人生时间线', '', caption, '', `记录 ${events.length} 轮已公开事件。`, ''];
  let currentYear = '', currentDate = '';
  for (const e of view.events) {
    const year = e.date.slice(0, 4);
    if (year !== currentYear) { timeline.push(`## ${year} 年`, ''); currentYear = year; currentDate = ''; }
    if (e.date !== currentDate) { timeline.push(`### ${e.date}`, ''); currentDate = e.date; }
    timeline.push(`- ${text(e.summary)}`);
  }
  timeline.push('');
  // Overview and JSON are published last; each file carries its own revision if a write is interrupted.
  for (const [name, value] of [['世界设定.md', settings], ['玩家档案.md', profile], ['人物档案.md', people.join('\n')], ['人生时间线.md', timeline.join('\n')], ['当前状态.json', json(view)], ['存档概览.md', overview]]) atomicWrite(dir, name, value);
  return { path: dir, revision: data.revision, files: ['存档概览.md', '世界设定.md', '玩家档案.md', '人物档案.md', '人生时间线.md', '当前状态.json'] };
}

export function writeGMView(dir, data) {
  mkdirSync(dir, { recursive: true });
  const name = '幕后资料_含剧透.json';
  atomicWrite(dir, name, json({ warning: '含所有幕后状态与事件研究，可能破坏沉浸感；仅供调试，不是可恢复数据库。手动导出，不会逐轮更新。', save_id: data.id, revision: data.revision, scenario: data.scenario, state: data.state, events: data.events }));
  return join(dir, name);
}
