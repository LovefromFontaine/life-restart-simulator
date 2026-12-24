# 人生重启模拟（Life Restart Simulator）

[English](README.md) | 简体中文

一个为 AI Agent 设计的持久化、开放式人生模拟引擎。回到过去的某个年代，或创建一条平行时间线；用自然语言行动、交流，体验普通生活或追求非凡目标，并让选择产生长期影响。

**聊天不是存档。SQLite 才是模拟世界的权威记录。** AI 负责主持和推演，数据库负责保存事实。

## 核心特色

- **玩家主导**：以自然语言自由行动，不受固定选项、预写剧情及强制成就路线限制。
- **持久化世界**：逐轮事务保存事件、人物身份、人际关系、世界事实和待办约定；可以开启新对话继续游玩。
- **按需恢复与回忆**：默认恢复视图不超过 6,500 个 Unicode 字符，支持定向读取人物、事件、状态路径和历史检索。
- **自主日程**：跟踪已登记的未来事件、提醒、截止日期及约定，防止悄无声息地跨过未处理的重要安排。
- **历史考据**：重大回合须进行真实资料研究，并以结构化档案区分史实、反事实推演与未知事项。
- **信息边界**：玩家已知内容与主持人幕后记录分离，自动生成尽量不剧透的可读存档。
- **脑内 AI 设定**：默认玩法允许玩家保留既有知识并独占虚构的脑内 AI 助手，但不会消除时代、现实资源及实际服务的限制。
- **可复现随机与记录校验**：稳定标签随机数、版本冲突检测、SHA-256 历史哈希链。

重心是经历人生，而非优化数值。即使玩家只说“继续”，世界也可以在主持人的推演下发展；重大个人决定始终由玩家选择。

## 架构

```text
玩家（自然语言）
       ↓
AI 主持人（AGENTS.md + 研究规程）
       ↓ 读取 / 回忆 / 随机 / 保存
Node.js CLI → SQLite（本地权威存档）
       ↓
自动生成玩家可读 Markdown / JSON
```

引擎负责持久化、校验、检索和时间保护，AI Agent 通过工具负责叙事、NPC 行为及历史合理性推演。它不是独立的大模型服务，也不是在后台实时运行所有人物的仿真系统。

## 运行环境

- Node.js **24 或更新版本**，使用内置的 `node:sqlite`。
- 支持本地文件与命令行的 AI Agent（例如 Codex、Claude Code）。历史题材建议使用具备联网研究能力的 Agent。
- 无需安装 npm 依赖、额外数据库或内置模型。实际 AI 服务的费用、额度及能力由所选服务决定。

## 快速开始

1. 克隆仓库，在支持 AI Agent 的工具中打开项目目录。
2. 向 Agent 发送：

   > 阅读 AGENTS.md，创建一段新的人生模拟。先询问我想要的起始年份、地点、身份和偏好，再创建新的本地情景与存档。

   主持人应在 `local-scenarios/` 创建配置并调用引擎。未经玩家主动提供或许可，不应自动导入现实个人资料。

3. 也可以手动初始化随附的**独立虚构示例**：

   ```sh
   node engine/life.mjs init demo scenarios/example.json
   node engine/life.mjs resume demo
   ```

4. 下次从同一目录打开新对话时，向 Agent 发送：

   > 恢复 demo 存档，从最新事件继续。

   新会话通常只需恢复一次；有多个存档时指定 ID。

### 日常回合示例

AI 主持人依据最新版本与实际行动推演，通过 UTF-8 标准输入提交 JSON。PowerShell 7：

```powershell
'{"importance":"everyday","public_summary":"我在陌生小镇四处看了看。","changes":{"player":{"location":"小镇广场"}},"tags":["探索"]}' | node engine/life.mjs save demo 0
```

Bash：

```bash
printf '%s' '{"importance":"everyday","public_summary":"我在陌生小镇四处看了看。","changes":{"player":{"location":"小镇广场"}},"tags":["探索"]}' | node engine/life.mjs save demo 0
```

两种命令任选其一，仅在新建的 `demo` 存档上使用版本 0。最后一个参数是**上一轮已知版本号**。成功提交后返回新版本、日期、视图同步状态以及适用的日程；若发生版本冲突，应重新恢复后再推进。

只有日期改变时才填写顶层 `date`。状态采用递归对象合并，数组整体替换。还可提供 `tags`、`character_ids`、`gm_notes` 和 `resume_summary`。重大事件使用 `importance: "major"`，并根据[研究规程](rules/research.md)附上 `research`。

## 命令参考

所有命令均以 `node engine/life.mjs` 开头。

| 命令 | 用途 |
| --- | --- |
| `init <ID> <scenario.json>` | 创建存档，不覆盖同名旧存档 |
| `list` | 列出本地存档 |
| `resume [ID]` | 快速恢复有限视图；必要时使用 `--full` |
| `context <ID> --character <ID或姓名>` | 获取指定人物完整资料 |
| `context <ID> --section <路径>` | 获取指定状态字段 |
| `context <ID> --event <版本号>` | 展开历史事件 |
| `context <ID> --index` | 查看人物和待办索引 |
| `recall <ID> <关键词> --limit 3` | 关键词回忆；用 `--revision N --full` 展开 |
| `agenda <ID> --through YYYY-MM-DD` | 快进前检查日程 |
| `research <ID> --revision N` | 读取重大事件研究档案，亦支持关键词 |
| `roll <ID> <稳定标签>` | 生成当轮可复现随机数 |
| `save <ID> <上一轮版本>` | 从标准输入提交一轮 JSON |
| `commit <ID> <turn.json>` | 旧式文件提交接口 |
| `verify <ID>` | 校验数据库、版本及事件哈希链 |
| `sync <ID>` | 重新生成可读视图；`--gm` 仅用于明确请求的幕后调试 |

例如：

```sh
node engine/life.mjs recall demo 探索
node engine/life.mjs verify demo
```

## 结构化日程

确定的日期应记录在 `changes.pending`：

```json
{
  "changes": {
    "pending": {
      "example_appointment": {
        "due_date": "2015-09-07",
        "remind_days_before": 3,
        "schedule_status": "scheduled",
        "description": "虚构预约",
        "status": "等待预约",
        "known_to_player": true
      }
    }
  }
}
```

日程按模拟时间计算，而非现实系统时钟。系统区分逾期、当日、提醒期和未来安排。跨多天快进前应检查目标日期以内的事项，并合理处理重要节点。已完成、取消或错过的事件保留在历史中。引擎不会自动编造结果，也不会在无人游玩时后台推进剧情。

## 存档与隐私

每段人生对应独立的 `saves/<ID>.sqlite`。每个版本包含完整状态快照和事件，并以 SHA-256 摘要与前一版本关联；另有初始情景与随机种子。事务成功后自动在 `saves/<ID>/` 生成 Markdown 与 JSON 可读视图。

- `state.player`、`world.public` 和 `event.public_summary` 保存玩家已知内容。
- NPC 使用稳定 ID，`known_to_player: true` 或 `visibility: "public"` 标记已知记录，`public` 存放玩家已知细节。
- `world.true_world` 和 `gm_notes` 可以存储幕后事实；主持人查询可能包含剧透，不能将原始工具输出直接作为剧情展示。
- 可读视图是数据库投影，不是可直接编辑的权威记录。若提交成功但同步失效，运行 `sync`，不要重复提交。

本仓库不包含实际游玩记录。运行中产生的存档、本地情景、研究笔记和数据库应保持私密，并在没有写入时备份 SQLite 文件。可以通过 `LIFE_SAVE_DIR` 环境变量修改存档位置，使用其他目录时也必须确保它不会被加入版本控制。

哈希链可检测不一致的修改，不是数字签名或针对恶意攻击者的安全保障。信息分离仍依赖主持人正确填写可见性字段。

## 项目结构

```text
AGENTS.md                 AI 主持人运行规约
engine/
  life.mjs                CLI、校验、事务、事件历史
  resume.mjs              限定长度的恢复视图和预览
  schedule.mjs            日程与跨日保护
  views.mjs               玩家可读视图和可选幕后视图
  life.test.mjs           自动化回归测试
rules/research.md         历史考据与反事实推演规程
scenarios/example.json    独立虚构的示例情景
LICENSE                   MIT 许可证
```

随附示例与测试均为合成数据，不是游玩存档。玩家可使用 AI 支持的任何语言游玩。

## 测试

```sh
node --test engine/life.test.mjs
```

测试使用独立临时数据库，覆盖版本冲突、哈希完整性、限定视图、研究档案、确定性随机、信息边界与日程保护。

## 当前范围与限制

该项目实现的是持久化、可检索、可校验的模拟内核。史实准确性、NPC 行为、研究质量和叙事仍由 AI 主持人负责。研究档案的结构校验不能保证事实正确或反事实结论必然成立。NPC 和外部事件在回合内主动推演，并非后台多智能体独立运行；关键词回忆并非语义搜索。当前不包含独立图形客户端或分支时间线界面。

## 许可证

[MIT](LICENSE)。
