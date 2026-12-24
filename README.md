# Life Restart Simulator

English | [��������](README.zh-CN.md)

A persistent, open-ended life simulation engine designed for AI agents. Re-enter a historical era or create an alternate world. Speak and act in natural language, follow an ordinary life or pursue extraordinary ambitions, and let your choices have lasting consequences.

**The conversation is not the save file.** SQLite is the authoritative record of the simulated world. The AI is the game master, not the database.

## What makes it different?

- **Player agency:** describe any action in your own words, without a fixed menu, scripted plot, or mandatory achievement path.
- **Persistent world:** transactionally save each turn, NPC identities, relationships, world facts, and outstanding commitments. Resume in a new conversation without relying on chat memory.
- **Bounded context and recall:** recover a concise summary (6,500 Unicode characters by default), retrieve specific characters or events, and search the historical event log when needed.
- **A living calendar:** track upcoming events, reminders, deadlines and commitments in simulation time. The engine prevents silently skipping unresolved scheduled events.
- **Historical grounding:** consequential turns require a structured research record; distinguish documented facts, plausible counterfactuals, and uncertainty.
- **Player knowledge vs. hidden world state:** generate spoiler-conscious, human-readable records separately from the internal GM state.
- **A fictional in-mind AI:** the default premise gives the player a private assistant and retained knowledge. Neither the game master's real API limits nor the era's physical constraints disappear.
- **Reproducible randomness and history integrity:** use deterministic labeled rolls, revision checks and a SHA-256 event chain.

The emphasis is on experiencing life rather than maximizing stats. The world may continue developing when the player simply says "continue," but the player retains control of important personal decisions.

## Architecture

```text
Player (natural language)
           |
           v
AI game master (AGENTS.md + research rules)
           |
           | read / recall / roll / save
           v
Node.js CLI --> SQLite (local authoritative state)
           |
           +--> Markdown + JSON player-facing views
```

The engine supplies persistence, validation, retrieval, and scheduling. The AI agent reasons about NPC behavior, historical plausibility, and narration using its tools. The engine is not a standalone LLM service or a continuous, independent simulation of every person.

## Requirements

- Node.js **24 or newer**, which includes `node:sqlite`.
- An AI agent with local file access and a shell (for example, Codex or Claude Code). An agent capable of researching the web is recommended for historical gameplay.
- No npm dependencies, external database, or bundled LLM. Any AI service usage costs and limits depend on the service chosen.

## Quick start

1. Clone this repository and open its directory in a compatible AI agent.
2. Ask the agent:

   > Read AGENTS.md and start a new life simulation. Ask me for my starting year, location, identity, and preferences, then create a new local scenario and save.

   The agent should create a new configuration under `local-scenarios/` and call the engine. Do not import private real-life data unless you explicitly choose to provide it.

3. Alternatively, initialize the bundled **fictional** example manually:

   ```sh
   node engine/life.mjs init demo scenarios/example.json
   node engine/life.mjs resume demo
   ```

4. To return later, open the same directory and say:

   > Resume the demo save and continue from its latest event.

   The agent should run `resume` once. With multiple saves, provide the desired ID.

### Example: a normal turn

The AI game master reads the current revision, determines the consequences of the player's action, and submits UTF-8 JSON. On PowerShell 7:

```powershell
'{"importance":"everyday","public_summary":"I looked around the unfamiliar town.","changes":{"player":{"location":"Town square"}},"tags":["exploration"]}' | node engine/life.mjs save demo 0
```

In Bash:

```bash
printf '%s' '{"importance":"everyday","public_summary":"I looked around the unfamiliar town.","changes":{"player":{"location":"Town square"}},"tags":["exploration"]}' | node engine/life.mjs save demo 0
```

These commands are alternatives. Run only one on a fresh `demo` save. The last argument is the **expected previous revision**, not a target revision. A successful save returns the new revision, date, view status, and agenda when applicable. A revision conflict requires reloading before making another change.

Pass `date` at the top level only when advancing the simulation date. State changes use recursive object merging; arrays are replaced. Optional fields include `tags`, `character_ids`, `gm_notes`, and `resume_summary`. Consequential turns use `importance: "major"` and require `research` following [the research rules](rules/research.md).

## Commands

| Command | Purpose |
| --- | --- |
| `init <id> <scenario.json>` | Create a new save (never overwrites an existing save). |
| `list` | List local saves. |
| `resume [id]` | Restore a bounded overview; use `--full` only when necessary. |
| `context <id> --character <id-or-name>` | Get a character's full record. |
| `context <id> --section <path>` | Retrieve one state section. |
| `context <id> --event <revision>` | Retrieve a historical event. |
| `context <id> --index` | Inspect character and pending-item indexes. |
| `recall <id> <keywords> --limit 3` | Search events by keyword; use `--revision N --full` for full details. |
| `agenda <id> --through YYYY-MM-DD` | Inspect the calendar before advancing time. |
| `research <id> --revision N` | Retrieve a major turn's research dossier; also supports keywords. |
| `roll <id> <stable-label>` | Generate reproducible randomness for the current revision. |
| `save <id> <previous-revision>` | Commit one turn from UTF-8 JSON on stdin. |
| `commit <id> <turn.json>` | Alternative file-based transaction format. |
| `verify <id>` | Check database integrity and the event hash chain. |
| `sync <id>` | Regenerate readable views; use `--gm` only for explicit spoiler/debug access. |

Prefix each command with `node engine/life.mjs`. For example:

```sh
node engine/life.mjs recall demo exploration
node engine/life.mjs verify demo
```

## Calendar and simulation time

A scheduled item is recorded in `changes.pending` under a stable ID:

```json
{
  "changes": {
    "pending": {
      "example_appointment": {
        "due_date": "2015-09-07",
        "remind_days_before": 3,
        "schedule_status": "scheduled",
        "description": "A fictional appointment",
        "status": "Awaiting the appointment",
        "known_to_player": true
      }
    }
  }
}
```

The agenda is derived from simulated dates, not the computer clock. Items may become `overdue`, `due`, `reminder`, or `upcoming`. Before a multi-day jump, inspect the target range and resolve significant due events. Completed, cancelled and missed events remain in the historical record. The engine does not invent outcomes or act in the background when nobody is playing.

## Save format and privacy

Each playthrough has its own `saves/<id>.sqlite` database. Each revision includes a state snapshot and an event, linked to the preceding revision by a SHA-256 digest. Save metadata includes the initial scenario and a random seed. Readable Markdown and JSON views are generated in `saves/<id>/` after a successful transaction.

- `state.player`, `world.public` and `event.public_summary` contain player-known information.
- NPCs use stable IDs; `known_to_player: true` or `visibility: "public"` marks known records, and `public` stores player-known details.
- `world.true_world` and `gm_notes` may contain hidden facts. Host-facing commands can expose them, so do not present raw output to players.
- The public views are derived, not editable authoritative records. If a view becomes stale after a successful save, use `sync` rather than committing again.

Runtime data, original playthroughs, local scenarios, research notes, and database files are not part of this repository. Keep those files private and back up the SQLite files while no process is writing. The optional environment variable `LIFE_SAVE_DIR` selects a different save directory; ensure that directory is also excluded from version control.

The hash chain detects accidental or inconsistent edits; it is not a cryptographic signature or an adversarial-proof security boundary. Narrative privacy depends on what the GM records in the appropriate visibility fields.

## Project structure

```text
AGENTS.md             Game-master operating instructions
engine/
  life.mjs            CLI, state validation, transactions, event history
  resume.mjs          Bounded context and previews
  schedule.mjs        Calendar validation and time-jump protection
  views.mjs           Player-readable and optional GM views
  life.test.mjs       Automated engine regression tests
rules/research.md     Historical research and counterfactual methodology
scenarios/example.json  Fictional starting configuration
LICENSE              MIT license
```

The included example and test cases are synthetic, not a recorded playthrough. The agent instructions and research rules are written in Chinese; multilingual agents can follow them, and the simulation itself can be played in any supported language.

## Tests

```sh
node --test engine/life.test.mjs
```

Tests use separate temporary databases. They cover revision conflicts, hash corruption, bounded resume, research validation, consistent random rolls, visibility, and scheduled event protection.

## Current scope

The engine provides a durable, inspectable state layer. Historical accuracy, credible NPC behavior, research quality, and prose still depend on the AI agent. A valid research dossier cannot guarantee a correct source or counterfactual prediction. External events and autonomous NPC behavior are advanced by the GM during turns, not by a background multi-agent system. Keyword recall is not semantic search, and the current engine does not provide a graphical client or a branching timeline interface.

## License

[MIT](LICENSE).
