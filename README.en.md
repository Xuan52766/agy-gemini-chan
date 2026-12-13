<div align="center">
  <img src="./assets/geminichan/chibi_base.png" width="120" alt="Gemini-chan" />
  <h1>agy-gemini-chan</h1>
  <p><strong>A local-first AI companion for Antigravity 2.0 — with long-term memory, evolving mood, a 3D star map, and proactive check-ins</strong></p>

  <p>
    <a href="https://github.com/Xuan52766/agy-gemini-chan/releases"><img src="https://img.shields.io/badge/version-v1.8.0-blue" alt="Version v1.8.0" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen" alt="Node >= 20.0.0" />
    <img src="https://img.shields.io/badge/dependencies-0-success" alt="Zero Dependencies" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Attribution--ShareAlike-informational" alt="License Attribution Share-Alike" /></a>
  </p>

  <p>
    <a href="./README.md">繁體中文</a> ·
    <strong>English</strong> ·
    <a href="./README.ja.md">日本語</a>
  </p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#features">Features</a> ·
    <a href="#faq">FAQ</a> ·
    <a href="./使用手冊.md">Manual (zh-TW)</a> ·
    <a href="./CHANGELOG.md">Changelog</a>
  </p>
</div>

> **Derivative Notice**: This project is derived from **Yuuyuko-uu**'s [`dsh-fish-memory`](https://github.com/Yuuyuko-uu/dsh-fish-memory), [`dsh-feiyu-mood`](https://github.com/Yuuyuko-uu/dsh-feiyu-mood), [`dsh-xingxi`](https://github.com/Yuuyuko-uu/dsh-xingxi), and [`dsh-speak-up`](https://github.com/Yuuyuko-uu/dsh-speak-up) under the [Yuuyuko-uu Plugin License 1.2](./licenses/LICENSE-Yuuyuko-uu). It also integrates huaizhuanghub's [`dsh-persona-dafeiyu`](https://www.npmjs.com/package/dsh-persona-dafeiyu) (MIT), the [`jieba`](https://github.com/fxsjy/jieba) dictionary (MIT), and draws design inspiration from chenkezhen480's [`dsh-world`](https://github.com/chenkezhen480/dsh-world) (MIT). See [Credits & License](#credits--license) for the full list of adaptations.

<p align="center">
  <img src="./docs/screenshot-nest.jpg" width="48%" alt="Gemini-chan Cat Nest: mood, bond, and care actions" />
  <img src="./docs/screenshot-starmap.jpg" width="48%" alt="Xingxi 3D memory star map and timeline" />
</p>

## What Is This?

`agy-gemini-chan` is a project-scoped **Antigravity 2.0** plugin. Open this folder as your primary workspace and your agent gains a customizable persona, persistent memory, an 8-dimension mood system, and a dedicated **"Gemini-chan Cat Nest"** side panel where you can interact with her, browse her diary, and explore a 3D star map of shared memories.

- **Zero extra API keys & zero npm dependencies**: Runs purely on Node.js `>= 20`, using whatever model you already use inside Antigravity.
- **Workspace scope** — Companion context is injected only in the primary project workspace. Scheduled work can continue for registered chats.
- **Bring your own persona**: Ships with a clean neutral starter template (no hardcoded personal character data) so you can write or import your own `.md` / `.txt` persona.
- **Language note**: The Sidecar UI labels and default prompt templates are currently in Traditional Chinese (`zh-TW`), while your persona and all 39 injected prompts can be edited into English, Japanese, or any language from the Prompt Studio tab.

## [What’s new in v1.8.0](https://github.com/Xuan52766/agy-gemini-chan/releases/tag/v1.8.0)

- Run `node scripts/context.mjs summary` on an initialized project or restored package to check [startup context](docs/context.md) locally. It prints counts and needs no model. A chat client and model are still required for conversations.
- [Private archives](docs/archive.md) are opt-in. The [migration ZIP](docs/portable.md) contains **unencrypted** conversations and attachments. Keep it private. Back up `data/archive/` separately from ordinary backups and upgrade snapshots.
- Xingxi now tracks dispatch and diary writes separately. Check the diary before retrying. Telegram workers coordinate across processes to prevent concurrent delivery of the same job.

## Features

| Module | What It Does |
| :--- | :--- |
| **Cat Nest Sidecar UI** | Chibi sprites react dynamically to mood, 8 emotion dimensions, and sleep state. Includes 6 care actions (pet, feed, play, hug, kiss, nap/wake), bond levels, daily warmth, and custom sprite uploads. |
| **Long-Term Memory** | Automatically remembers important facts from conversation and recalls relevant memories on demand; inspect, edit, or disable entries in the panel. |
| **Xingxi Archive & Topic Wiki** | 8-chapter memory card, daily first-person diaries (read-only lock for past days), and interconnected `[[wikilink]]` topic pages with an interactive **3D Star Map** and chronological playback. |
| **8-Dim Mood Engine** | Updates mood score and 8 emotional dimensions in-turn via MCP (plus a local semantic fallback on `Stop`), naturally coloring tone and switching sprites. |
| **Proactive Speak-Up** | Initiates messages on customizable peak/valley schedules or agent-planned reminders/routines, with smart anti-spam silence brakes and optional RSS / YouTube / weather topic seeds (ships in `dryRun` mode by default). |
| **Scoped Personas** | Two-tier `session > project` persona catalog. Automatically re-anchors your persona and live mood after `CHECKPOINT` context compaction in long conversations. |
| **Telegram Bridge** *(Optional)* | Two-way mobile chat with image/file transfer over outbound HTTPS Long Polling — no public IP or port forwarding required. |
| **Prompt Studio & Redacted Backup** | Edit or reset all **39 injected prompts** (including dedicated awake/sleep prompts for every nest event) from the UI, and export a one-click UTF-8 ZIP backup with automatic secret redaction. |

### Privacy & Network

- All personal data (memories, diaries, mood history, personas, configs) stays locally under `data/` and is excluded by `.gitignore`.
- The plugin makes **zero outbound network requests** unless you explicitly opt in to **Telegram Bridge** or **Fresh Browse** (both off by default).
- When active inside this workspace, recalled memories and persona context are sent to your active Antigravity model just like regular chat turns.

---

## Quick Start

### 1. Requirements

- [Node.js](https://nodejs.org/) `>= 20.0.0`
- Antigravity 2.0

### 2. Clone & Register

**With Git (recommended for one-click updates):**

```bash
git clone https://github.com/Xuan52766/agy-gemini-chan.git
cd agy-gemini-chan
node scripts/setup-sidecar.mjs
```

**Without Git:** Download the latest source archive from [Releases](https://github.com/Xuan52766/agy-gemini-chan/releases), extract it to a permanent folder, and run `node scripts/setup-sidecar.mjs` (or double-click `scripts\setup.cmd` on Windows).

> [!NOTE]
> `setup-sidecar.mjs` registers the absolute path of this folder in `~/.gemini/config/plugins/gemini-cat/` so Antigravity can load the sidebar and MCP tools. If you move or rename the folder later, re-run `node scripts/setup-sidecar.mjs --force` from the new location.

### 3. Enable in Antigravity

1. Open this folder in Antigravity 2.0 as the **first (primary) workspace**.
2. In **Customizations → Plugins**, make sure **Gemini-chan 貓窩伴侶** is enabled, then toggle on the **Gemini-chan 貓窩** panel under **UI Extensions** (reload the window if it does not appear; if you just installed Node.js, **fully restart** Antigravity).
3. Open the **Persona (人設)** tab in the side panel to enable the built-in neutral template or import your own persona file.

### 4. Recommended Settings

- **MCP permissions** — Grant tools only in trusted workspaces. AGY may prompt for approval during scheduled work.
- **Proactive Speak-Up**: Starts in **Dry Run** mode by default. Configure your preferred hours in the **Speak-Up (搭話)** tab and uncheck Dry Run when ready.

---

## Upgrading & Backup

```bash
node scripts/update.mjs
```

On Windows, you can also double-click `scripts\update.cmd`. Before applying updates (both Git and ZIP installs), the updater automatically snapshots selected folders in `data/` and root `AGENTS.md` to `~/.gemini/config/backups/agy-gemini-chan/` (keeping the latest 5 backups) and runs the full test suite. Fully exit and restart Antigravity after upgrading. Check that old sidecars have stopped before reopening.

To create a regular backup with selected secrets redacted, run the following command.

```bash
node scripts/backup.mjs
```

(Also available as a one-click button at the top of the **Prompts (提示)** tab. Telegram `botToken` is automatically replaced with `<REDACTED_BOT_TOKEN>`, and `.env` files are excluded.)

## Uninstall

1. Delete `~/.gemini/config/plugins/gemini-cat/`.
2. Delete this repository folder (back up `data/` first if you want to keep your memories and diaries).
3. Optionally remove `~/.gemini/config/backups/agy-gemini-chan/`.

---

## FAQ

<details>
<summary><strong>Will this affect my other coding projects?</strong></summary>

Other workspaces receive no companion context. The panel hides private views when notified of a workspace change. In AGY, `PreToolUse` denies out-of-scope companion calls and returns `ask` for other MCP calls, respecting saved approvals. This guard does not cover direct MCP clients. Background jobs can still run for registered chats.

</details>

<details>
<summary><strong>Will growing memories and diaries blow up token usage?</strong></summary>

No. Older diaries and wiki page bodies remain on disk and are retrieved only via MCP tools when needed. Turn 1 uses strict character budgets (memory card 8,000 chars, wiki catalog 2,000 chars, recent 3-day diaries 4,000 chars, older 27-day keyword index 1,200 chars). Ordinary turns with no state changes inject `{}` (0 tokens), and `CHECKPOINT` compaction only re-injects your persona and live mood anchor.

</details>

<details>
<summary><strong>PowerShell blocks <code>npm</code> commands on Windows?</strong></summary>

Run `node scripts/setup-sidecar.mjs` / `node scripts/update.mjs` directly, or double-click the `.cmd` wrappers in `scripts/` — none of them depend on PowerShell `ExecutionPolicy`.

</details>

---

## For Developers

<details>
<summary><strong>Architecture, 15 MCP Tools & Tests</strong></summary>

```mermaid
flowchart LR
  subgraph Host["Antigravity 2.0 Lifecycle"]
    SS["SessionStart Hook"] --> PI["PreInvocation Hook"]
    PI -->|"Turn 1 / Delta & Post-Compaction Anchor"| LLM["Agent + 15 MCP Tools"]
    LLM --> GUARD["PreToolUse / MCP"]
    LLM --> PT["PostToolUse Hook"]
    LLM --> ST["Stop Hook"]
  end
  subgraph Sidecar["Node Sidecar Aux Pane & Daemon"]
    UI["Cat Nest UI / 3D Star Map / Prompt Studio / Backup"]
    TG["Telegram Long Polling Worker"]
  end
  Host <-->|"withFileLockSync / Atomic Writes (data/*)"| Sidecar
```

- **15 MCP Tools (`gemini-cat_companion`)**: `remember`, `recall`, `memory_forget`, `xingxi`, `xingxi_read`, `xingxi_open`, `xingxi_wiki_write`, `xingxi_append`, `xingxi_diary`, `xingxi_pickup`, `mood_status`, `mood_update`, `nest_interact` (`pet`/`feed`/`play`/`comfort`/`kiss`/`nap`/`sleep`/`wake`), `speak_up_plan`, `telegram_send`.
- **Telegram Security Model**: Outbound-only HTTPS Long Polling, `crypto.randomInt` pairing codes with 5-fail lockout, single-chat binding lock (`lockSingleChat`), marker neutralization, and `realpathSync.native` path allowlisting that blocks `.env`, private keys, credentials, configs, and symlink escapes.
- **Run tests** (pure `node:test`, zero dependencies):
  ```bash
  node --test tests/*.test.mjs
  ```

</details>

---

## Credits & License

Distributed under **[LICENSE](./LICENSE)** (Attribution Share-Alike, preserving the unmodified upstream **[Yuuyuko-uu Plugin License 1.2](./licenses/LICENSE-Yuuyuko-uu)**, with `dsh-xingxi` additionally referencing `1.1`). Modifications and original additions in this repository are `Copyright (c) 2026 Xuan52766` (see [NOTICE](./NOTICE)). Upstream projects:

| Component | Author | Upstream | Version / License |
| :--- | :--- | :--- | :--- |
| Long-term memory | Yuuyuko-uu | [`Yuuyuko-uu/dsh-fish-memory`](https://github.com/Yuuyuko-uu/dsh-fish-memory) | `v1.6.3` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| Mood engine | Yuuyuko-uu | [`Yuuyuko-uu/dsh-feiyu-mood`](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) | `v0.9.6` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| Xingxi & 3D star map | Yuuyuko-uu | [`Yuuyuko-uu/dsh-xingxi`](https://github.com/Yuuyuko-uu/dsh-xingxi) | `v0.3.8` · Yuuyuko-uu 1.1 / 1.2 |
| Proactive speak-up | Yuuyuko-uu | [`Yuuyuko-uu/dsh-speak-up`](https://github.com/Yuuyuko-uu/dsh-speak-up) | `v0.3.3` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| Scoped persona | huaizhuanghub | [`dsh-persona-dafeiyu`](https://www.npmjs.com/package/dsh-persona-dafeiyu) | MIT License |
| Topic wiki reference | chenkezhen480 | [`chenkezhen480/dsh-world`](https://github.com/chenkezhen480/dsh-world) | MIT License |

### Summary of Porting & Modifications (per License Section 5(c))

1. **Platform Port**: Ported from DSH / Cordis plugin architecture to a native Antigravity 2.0 Plugin (`hooks.json`, Stdio MCP Server, Skills, and `sidecar_sdk` Web UI) with delta injection and post-`CHECKPOINT` persona/mood refresh.
2. **Workspace checks** — Scope personas to the session or project, check the primary workspace in hooks, and verify conversation targets before dispatch.
3. **Zero-External-API Mood Evaluation**: Replaced external judge API calls with in-conversation MCP `mood_update` (with first-person `innerThought`) backed by a local `Stop`-hook semantic fallback.
4. **Topic Wiki & Prompt Studio**: Added `認識/` wikilink pages, `目錄.md`, and centralized customization for all 39 injected prompt templates.
5. **Companion UI & Operations**: Added the Gemini-chan Cat Nest side panel (6 care actions, custom sprites, bond/warmth), cross-process file locking, Telegram Long Polling bridge, redacted UTF-8 ZIP backup, non-destructive setup, and backup-first updater.
