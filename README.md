<div align="center">
  <img src="./assets/geminichan/chibi_base.png" width="120" alt="Gemini-chan" />
  <h1>agy-gemini-chan</h1>
  <p><strong>住在 Antigravity 2.0 工作區裡、會記得你、有心情、會主動找你聊天的 AI 伴侶</strong></p>

  <p>
    <a href="https://github.com/Xuan52766/agy-gemini-chan/releases"><img src="https://img.shields.io/badge/version-v1.8.0-blue" alt="Version v1.8.0" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen" alt="Node >= 20.0.0" />
    <img src="https://img.shields.io/badge/dependencies-0-success" alt="Zero Dependencies" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Attribution--ShareAlike-informational" alt="License Attribution Share-Alike" /></a>
  </p>

  <p>
    <strong>繁體中文</strong> ·
    <a href="./README.en.md">English</a> ·
    <a href="./README.ja.md">日本語</a>
  </p>

  <p>
    <a href="#快速開始">快速開始</a> ·
    <a href="#功能一覽">功能一覽</a> ·
    <a href="#常見問題">常見問題</a> ·
    <a href="./使用手冊.md">使用手冊</a> ·
    <a href="./CHANGELOG.md">更新紀錄</a>
  </p>
</div>

> **派生聲明**：本專案派生自 **Yuuyuko-uu** 的 [`dsh-fish-memory`](https://github.com/Yuuyuko-uu/dsh-fish-memory)、[`dsh-feiyu-mood`](https://github.com/Yuuyuko-uu/dsh-feiyu-mood)、[`dsh-xingxi`](https://github.com/Yuuyuko-uu/dsh-xingxi)、[`dsh-speak-up`](https://github.com/Yuuyuko-uu/dsh-speak-up)（原作者 Yuuyuko-uu），依 [Yuuyuko-uu 插件許可 1.2](./licenses/LICENSE-Yuuyuko-uu) 公開衍生；另整合 huaizhuanghub [`dsh-persona-dafeiyu`](https://www.npmjs.com/package/dsh-persona-dafeiyu)（MIT）、[`jieba`](https://github.com/fxsjy/jieba) 詞表（MIT），並參考 chenkezhen480 [`dsh-world`](https://github.com/chenkezhen480/dsh-world)（MIT）。移植與修改內容詳見[致謝與授權](#致謝與授權)。

<p align="center">
  <img src="./docs/screenshot-nest.jpg" width="48%" alt="Gemini-chan 貓窩：心情、羈絆與照護互動" />
  <img src="./docs/screenshot-starmap.jpg" width="48%" alt="星汐 3D 記憶星圖與年輪時間軸" />
</p>

## 這是什麼？

`agy-gemini-chan` 是一個 Antigravity 2.0 外掛。把這個資料夾當成工作區開啟後，Agent 會變成一位有人設、有長期記憶、有心情起伏的伴侶，右側還會多一個「Gemini-chan 貓窩」面板，可以看她現在的心情、摸摸她、翻你們的記憶星圖。

- **不需要額外的 API Key**，也不用 `npm install`，只要 Node.js。
- **工作區範圍**：只有主要工作區符合時才注入伴侶內容。已登記對話的背景工作可繼續執行。

## [v1.8.0 更新重點](https://github.com/Xuan52766/agy-gemini-chan/releases/tag/v1.8.0)

- **想換電腦或離開 AGY**？可選用私人對話典藏、離線搬家包與上下文組裝工具。離線檢查不需要呼叫模型，開始聊天仍需接入模型。
- **拾星中斷時**，先看星汐面板的寫入狀態。派發成功後會等待寫入確認，完整模式還要等記憶卡與認識頁整理結束再換窗。
- **重啟後收到多份 Telegram 推送**？新版會協調多個側欄的收發工作。首次升級時請先確認舊版側欄已停止。

[完整更新紀錄](CHANGELOG.md) · [升級步驟](#升級)

## 功能一覽

| 功能 | 說明 |
| :--- | :--- |
| **貓窩側邊欄** | Q 版立繪會隨心情與作息（清醒／打盹／睡覺）變化；可以摸頭、餵食、陪玩、貼貼、親親，累積羈絆等級；立繪可自行替換 |
| **長期記憶** | 對話中提到的重要事情會被記下，之後相關話題自動想起；可在面板查看、修改、停用 |
| **星汐記憶卡與日記** | 八章記憶卡＋每日日記＋主題認識頁（支援 `[[雙向連結]]`），定時自動整理；附 3D 記憶星圖與年輪時間軸 |
| **心情系統** | 每輪對話後更新心情與 8 維情緒，會影響她的語氣與立繪 |
| **主動搭話** | 在你設定的時段主動開口（預設為試運行，確認後再開啟）；可選擇用 RSS／YouTube／天氣當話題來源 |
| **自訂人設** | 匯入自己的 `.md` / `.txt` 角色設定，或用內建中性範本；長對話壓縮（`CHECKPOINT`）後自動重注人設與心情 |
| **Telegram 橋接**（選用） | 用手機跟她聊天、收她傳來的圖片與檔案；不需要公網 IP |
| **提示詞全可改與一鍵備份** | 39 項注入提示詞（含親親互動清醒／打盹專屬提示）都能在「提示」分頁編輯或恢復預設，並可一鍵匯出自動去敏的 UTF-8 ZIP 備份 |

### 隱私與連網

- 記憶、日記、心情、人設等個人資料全部存在本專案的 `data/` 底下，已被 `.gitignore` 排除，不會被推上 Git。
- 本外掛本身只在你**開啟 Telegram 橋接**或**每日新鮮事**時連網，兩者預設都是關閉的。
- 記憶與人設會隨對話送進 Antigravity 目前使用的模型處理，這部分與一般 Antigravity 對話相同。

---

### 私人對話典藏（選用）

想在沒有 AGY 的電腦上檢查人設、日記和心情能否組成新對話，可執行 `node scripts/context.mjs summary`。詳細用法見[離線組裝新對話](docs/context.md)。

需要將程式、立繪、個人資料及已建立的典藏一起帶走時，請參閱[離線搬家與還原驗證](docs/portable.md)。搬家包是未加密的私人 ZIP，不會自行上傳。

如需在離開 AGY 後保留聊天原文與附件，請參閱[本機對話典藏與搬移](docs/archive.md)。典藏預設關閉，啟用後保存在 `data/archive/`，**需另外備份**。一般個人 ZIP 與升級快照都不包含這份典藏。

## 快速開始

### 1. 環境需求

- [Node.js](https://nodejs.org/) `>= 20.0.0`
- Antigravity 2.0

### 2. 下載並註冊

**用 Git（推薦，之後升級最方便）**

```bash
git clone https://github.com/Xuan52766/agy-gemini-chan.git
cd agy-gemini-chan
node scripts/setup-sidecar.mjs
```

**不用 Git**：從 [Releases](https://github.com/Xuan52766/agy-gemini-chan/releases) 下載最新的原始碼 `.zip`，解壓到**之後不會搬動**的位置，在該資料夾執行 `node scripts/setup-sidecar.mjs`。Windows 也可以直接雙擊 `scripts\setup.cmd`。

> [!NOTE]
> 註冊腳本會把這個資料夾的**絕對路徑**寫進 `~/.gemini/config/plugins/gemini-cat/`，讓 Antigravity 找得到側邊欄與 MCP 工具。之後若搬移或重新命名資料夾，請在新位置執行 `node scripts/setup-sidecar.mjs --force`。

### 3. 在 Antigravity 啟用

1. 用 Antigravity 2.0 開啟本專案資料夾，並確認它是**第 1 個（主要）工作區**。
2. 到 **Customizations → Plugins** 確認「Gemini-chan 貓窩伴侶」已啟用，再從 **UI Extensions** 打開「Gemini-chan 貓窩」側邊欄（沒出現時請重新載入視窗；若為剛安裝 Node.js，請**完整關閉並重啟** Antigravity）。
3. 打開貓窩的「**人設**」分頁，選用內建中性範本，或匯入自己的人設檔案。

看到右側面板出現 Gemini-chan 就代表安裝成功。開一個新對話，試著說：

- 「打開右側 Gemini-chan 貓窩看看現在的心情與狀態」
- 「用 /xingxi 通讀記憶卡與最近日記」
- 「幫我回憶一下我們之前約定過的事」

### 4. 建議設定

- **MCP 權限**：依需要在可信任的工作區授權工具。建議保留跨專案的權限確認，避免對全部工作區一律允許 `mcp(gemini-cat_companion/*)`。
- **主動搭話**：預設為試運行（不會真的開口）。到「搭話」分頁調好時段後，取消勾選「試運行」即可正式啟用。

---

## 升級

```bash
node scripts/update.mjs
```

Windows 也可以雙擊 `scripts\update.cmd`。更新器會備份主要個人資料和根目錄 `AGENTS.md`。**請另外備份 `data/archive/`**。更新後請完整退出並重開 Antigravity，讓側欄、Hooks 和 MCP 載入相同版本。

<details>
<summary>升級機制與進階參數</summary>

| 階段 | 機制 | 涵蓋範圍 |
| :--- | :--- | :--- |
| **升級前備份** | 備份主要個人資料（排除 `data/archive/`、 `.lock` / `.tmp-*`），最多保留 5 份 | `~/.gemini/config/backups/agy-gemini-chan/upgrade-<timestamp>/` |
| **安全更新** | Git 版執行 `git pull --ff-only`；ZIP 版下載最新 Release，依更新清單覆蓋程式、文件和資源 | 保留 `data/` 底下所有個人資料與 `/AGENTS.md` |
| **自動對齊與驗證** | 重新註冊外掛路徑並執行測試套件 | `~/.gemini/config/plugins/gemini-cat/`、`tests/*.test.mjs` |

| 參數 | 作用 |
| :--- | :--- |
| `--dry-run`, `-n` | 只顯示更新模式與備份路徑，不寫入任何檔案 |
| `--stash` | Git 模式下若有未提交的修改，先 `git stash push` 再更新 |
| `--force`, `-f` | ZIP 模式強制重新下載最新 Release，並強制同步外掛路徑 |
| `--skip-tests` | 升級後略過測試 |
| `--config-dir <dir>` | 指定自訂的 `.gemini/config` 目錄 |

若曾在「提示」分頁儲存過自訂提示詞，升級後仍會保留；需要新版預設時再點「恢復預設」。

</details>

## 解除安裝

1. 刪除 `~/.gemini/config/plugins/gemini-cat/`。
2. 刪除本專案資料夾（裡面的 `data/` 就是你所有的記憶與日記，需要的話請先備份）。
3. 升級備份位於 `~/.gemini/config/backups/agy-gemini-chan/`，不需要也可以一併刪除。

---

## 常見問題

<details>
<summary><strong>側邊欄沒有出現？</strong></summary>

依序確認：本專案是否為**第 1 個工作區**、**Customizations → Plugins** 是否已啟用外掛、**UI Extensions** 的開關是否打開；仍沒有的話請重新載入視窗。資料夾搬過位置的話，執行 `node scripts/setup-sidecar.mjs --force`。

</details>

<details>
<summary><strong>同時開了其他專案，會不會被影響？</strong></summary>

本專案是**第 1 個（主要）工作區**時，Hooks 才會注入伴侶內容。側邊欄收到外部工作區通知後會隱藏私人面板，帶有該工作區資訊的狀態查詢不會回傳個人快照。待機期間背景排程仍可能為已登記的貓窩對話運作。全域註冊的 MCP 工具可能仍對其他工作區可見，請只在可信任的專案授予工具權限。

AGY 執行 `call_mcp_tool` 時，`PreToolUse` 會檢查 `gemini-cat_companion` 的工作區。主要工作區不符時會要求宿主拒絕，未提供工作區清單時則檢查宿主傳入的 `cwd`。其餘呼叫回傳 `ask`，由 AGY 沿用已記住的授權或詢問使用者，包含其他 MCP 伺服器。此保護依賴 AGY 載入並執行 Hook，不涵蓋其他客戶端直接啟動的 MCP 程序。

</details>

<details>
<summary><strong>記憶和日記越來越多，Token 會不會越用越多？</strong></summary>

不會。歷史日記、主題頁正文與備份平時只存在硬碟上；新對話第 1 輪只載入有長度上限的內容（記憶卡 8,000 字、主題目錄 2,000 字、近 3 日日記 4,000 字、更早 27 日關鍵詞索引 1,200 字），之後的輪次沒有新狀態就不注入；僅在長對話觸發 `CHECKPOINT` 壓縮後才輕量重注人設與心情錨點。

</details>

<details>
<summary><strong>PowerShell 擋住 <code>npm</code> 指令？</strong></summary>

直接用 `node scripts/setup-sidecar.mjs`、`node scripts/update.mjs`，或雙擊 `scripts\` 底下的 `.cmd` 檔，都不受 `ExecutionPolicy` 影響。

</details>

<details>
<summary><strong>想找回升級前的資料？</strong></summary>

到 `~/.gemini/config/backups/agy-gemini-chan/upgrade-<timestamp>/`，裡面有升級前完整的 `data/` 與 `AGENTS.md`。

</details>

更完整的操作與數值規則請看 [使用手冊](./使用手冊.md)。

---

## 給開發者

<details>
<summary><strong>系統架構與低 Token 設計</strong></summary>

```mermaid
flowchart LR
  subgraph Host["Antigravity 2.0 Lifecycle"]
    SS["SessionStart Hook"] --> PI["PreInvocation Hook"]
    PI -->|"Turn 1 / 狀態變動差量注入"| LLM["Agent + 15 MCP Tools"]
    LLM --> GUARD["PreToolUse / MCP"]
    LLM --> PT["PostToolUse Hook"]
    LLM --> ST["Stop Hook"]
  end
  subgraph Sidecar["Node Sidecar Aux Pane & Daemon"]
    UI["Cat Nest UI / 3D Star Map / Prompt Studio / Scheduler"]
    TG["Telegram Long Polling Worker"]
  end
  Host <-->|"withFileLockSync / 原子寫入 (data/*)"| Sidecar
```

- **單次基底與差量注入**：人設、記憶卡、認識目錄、近期日記與各模組規則只在新對話第 1 輪或設定變更時由 `PreInvocation` 注入；其餘輪次沒有新召回記憶或狀態變動時回傳 `{}`（0 Token）。
- **工具續行過濾**：`inspectTranscriptTail` 與 `unwrapSidecarSystemEnvelope` 識別 MCP 工具續行與 `<SYSTEM_MESSAGE>` 外殼，避免重複注入。
- **跨行程檔案鎖**：Hooks、Sidecar 與 60 秒背景排程透過 `withFileLockSync` / `updateJsonLocked` 與 Windows atomic rename 重試保護併發寫入（[`core/storage.mjs`](core/storage.mjs)）。

| 模組 | 核心技術 | 實作 |
| :--- | :--- | :--- |
| 長期記憶 | 本地分詞、Zipf 泛詞過濾、IDF 證據評分、半衰期 $H = 30(1 + 2I)$、`factKey` 收斂 | [`core/memory.mjs`](core/memory.mjs)、[`core/tokenizer.mjs`](core/tokenizer.mjs) |
| 心情引擎 | 對話內 `mood_update`（含 `innerThought`）＋ `Stop` Hook 本地語意兜底 | [`core/mood.mjs`](core/mood.mjs) |
| 星汐與主題頁 | 八章記憶卡、`認識/*.md` 雙向連結、`.history/` 快照、舊日記唯讀鎖、增量拾星 | [`core/xingxi.mjs`](core/xingxi.mjs)、[`core/xingxi-wiki.mjs`](core/xingxi-wiki.mjs) |
| 提示詞工作坊 | 6 大時機群組、39 項注入提示詞 ＋ 去敏 UTF-8 ZIP 備份匯出 | [`core/prompts.mjs`](core/prompts.mjs)、[`core/backup.mjs`](core/backup.mjs) |
| 主動搭話 | 預約／固定節律／自主勿擾、峰谷擲骰、選用新鮮事話題種子 | [`core/speak-up.mjs`](core/speak-up.mjs)、[`core/fresh-browse.mjs`](core/fresh-browse.mjs) |
| 人設 | `session > project` 雙層作用域 | [`core/persona.mjs`](core/persona.mjs) |
| 貓窩 | 8 維情緒立繪、羈絆等級、陪伴暖度 | [`core/nest.mjs`](core/nest.mjs)、[`sidecar/`](sidecar/) |
| Telegram | HTTPS Long Polling、`/bind` 配對鎖定、檔案外傳白名單 | [`core/telegram.mjs`](core/telegram.mjs) |

</details>

<details>
<summary><strong>MCP 工具（15 項）與 Skills</strong></summary>

Skills：`/xingxi`（記憶卡、主題頁、日記檢索與拾星歸檔）、`/cat-nest`（貓窩狀態、照護與作息切換）。

| 類別 | 工具 | 功能 |
| :--- | :--- | :--- |
| **長期記憶** | `remember` | 寫入長期記憶，支援 `importance`、`tags`、`factKey`、`supersedes` |
| | `recall` | 依查詢句檢索記憶庫，不增加強化次數 |
| | `memory_forget` | 將指定 ID 標記為已取代以停用召回（資料保留可復原） |
| **星汐與認識頁** | `xingxi` | 通讀八章 `記憶卡.md` 並檢查重複章節 |
| | `xingxi_read` | 檢索記憶卡、認識頁、日記與原始對話（`keyword`、`kind`、`date`、`offset`） |
| | `xingxi_open` | 打開 `認識/<主題>.md` 或 `目錄`，回傳正文、分頁與雙向連結 |
| | `xingxi_wiki_write` | 建立、更新或刪除主題頁（`replace`/`append`/`delete`，自動留存 `.history/`） |
| | `xingxi_append` | 追加要點至第 1–8 章（自動去重） |
| | `xingxi_diary` | 寫入或追加今天／昨天的日記（舊日記唯讀保護） |
| | `xingxi_pickup` | 切出指定日期的原始對話素材供歸檔 |
| **心情與貓窩** | `mood_status` | 讀取心情分數、8 維情緒、羈絆進度與人設摘要 |
| | `mood_update` | 更新本輪心情、8 維情緒與 `innerThought` |
| | `nest_interact` | 照護互動或作息切換（`pet`/`feed`/`play`/`comfort`/`kiss`/`nap`/`sleep`/`wake`） |
| **排程與外部** | `speak_up_plan` | 單次／批次預約、`add_routine`、自主勿擾（`silence`）與模組開關 |
| | `telegram_send` | 透過已綁定的 Telegram Bot 傳送文字、圖片或白名單內檔案 |

</details>

<details>
<summary><strong>Telegram 安全模型</strong></summary>

- **純出站 Long Polling**：由 Sidecar 主動輪詢 `api.telegram.org`，不需公網 IP、Port Forwarding 或反向代理。
- **避免多個側欄重複推送**：同一資料目錄由最新啟動的側欄接手背景工作，收訊與寄件匣各自限制同時只有一個程序處理。Windows 會在啟動時透過 PowerShell 查詢一次 AGY 父程序，辨識成功後會在 AGY 退出時停止側欄。若曾使用會殘留背景程序的舊版，首次升級請先完整退出 AGY 並確認舊側欄已結束。
- **綁定保護與速率限制**：配對碼由 `crypto.randomInt` 產生；同一來源 `/bind` 連續失敗 5 次鎖定 15 分鐘；預設 `lockSingleChat`，首次綁定後阻擋其他帳號接入。
- **輸入中和與路徑驗證**：`neutralizeTelegramMarkers` 跳脫外部訊息夾帶的內部標籤；外傳檔案經 `realpathSync.native` 解析，封鎖 `.env`、`*.pem` / `*.key`、`id_rsa*`、`credentials*.json`、`data/**/config.json`、`runtime/`、`.git/` 與 symlink / junction 跳脫。
- **桌面活躍自動靜音**：桌面端對話後的設定窗期內（預設 15 分鐘），非 Telegram 觸發的推播會切換為 `skip` 或 `silent`；來自 Telegram 的提問一律即時回覆。

</details>

<details>
<summary><strong>目錄結構與測試</strong></summary>

```text
agy-gemini-chan/
├── .agents/plugins/gemini-cat/   # Plugin 清單、Hooks、MCP、Skills 與 Sidecar 設定
├── assets/geminichan/            # Q 版立繪
├── core/                         # 領域模組（記憶、心情、星汐、提示詞、搭話、人設、貓窩、Telegram）
├── hooks/                        # SessionStart / PreInvocation / PreToolUse / PostToolUse / Stop
├── mcp/                          # Stdio JSON-RPC 2.0 MCP Server
├── scripts/                      # setup-sidecar.mjs / update.mjs / backup.mjs 與 Windows .cmd
├── sidecar/                      # Node HTTP Server 與貓窩前端
├── tests/                        # node:test 測試
└── data/                         # 本機個人資料（由 .gitignore 排除，不進版本控制）
```

```bash
node --test tests/*.test.mjs
```

</details>

---

## 致謝與授權

本專案依 **[LICENSE](./LICENSE)**（同等遵守並完整保留上游 **[Yuuyuko-uu 插件許可 1.2](./licenses/LICENSE-Yuuyuko-uu)**，原 `dsh-xingxi` 另附 `1.1` 版條款）公開釋出；本專案之移植改寫與新增模組版權歸屬 `Copyright (c) 2026 Xuan52766`（詳見 [NOTICE](./NOTICE)）。上游專案如下：

| 上游元件 | 原作者 | 原始倉庫 / 套件 | 對齊版本 / 授權 |
| :--- | :--- | :--- | :--- |
| 長期記憶 | Yuuyuko-uu | [`Yuuyuko-uu/dsh-fish-memory`](https://github.com/Yuuyuko-uu/dsh-fish-memory) | `v1.6.3` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| 心情引擎 | Yuuyuko-uu | [`Yuuyuko-uu/dsh-feiyu-mood`](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) | `v0.9.6` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| 星汐記憶卡與星圖 | Yuuyuko-uu | [`Yuuyuko-uu/dsh-xingxi`](https://github.com/Yuuyuko-uu/dsh-xingxi) | `v0.3.8` · Yuuyuko-uu 1.1 / 1.2 |
| 主動搭話 | Yuuyuko-uu | [`Yuuyuko-uu/dsh-speak-up`](https://github.com/Yuuyuko-uu/dsh-speak-up) | `v0.3.3` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| 雙層作用域人設 | huaizhuanghub | [`dsh-persona-dafeiyu`](https://www.npmjs.com/package/dsh-persona-dafeiyu) | MIT License |
| 主題認識頁設計參考 | chenkezhen480 | [`chenkezhen480/dsh-world`](https://github.com/chenkezhen480/dsh-world) | MIT License |

### 移植與修改內容（依許可條款第 5 條第 c 項列明）

1. **運行平台重構**：由 DSH / Cordis 插件架構移植為 Antigravity 2.0 原生 Plugin（`hooks.json`、Stdio MCP Server、Skills 與 `sidecar_sdk` Web UI），並以 `injectedPersonaHash`＋`inspectTranscriptTail`＋`unwrapSidecarSystemEnvelope` 實作差量注入。
2. **單一工作區隔離與雙層人設**：收斂全域切換設計為「單一對話覆寫 ＞ 專案共用」雙層架構，於 Hooks、MCP 與 Sidecar 推播入口實作主要工作區與已登記對話驗證（[`core/bridge.mjs`](core/bridge.mjs)、[`core/storage.mjs`](core/storage.mjs)）。
3. **對話內零外部 API 心情評估**：改由現行對話內模型呼叫 `mood_update`（支援第一人稱 `innerThought`）搭配 `Stop` Hook 本地語意分析兜底。
4. **主題認識頁與提示詞工作坊**：參考 `dsh-world` 新增 `認識/` 主題頁與 `目錄.md`，並集中管理全時機注入提示詞。
5. **擴充伴侶體驗與工程維運**：新增「Gemini-chan 貓窩」Q 版情緒立繪、羈絆暖度系統、跨行程獨佔檔案鎖、Telegram Long Polling 安全橋接，以及非破壞性安裝腳本（[`scripts/setup-sidecar.mjs`](scripts/setup-sidecar.mjs)）與自動備份無損更新器（[`scripts/update.mjs`](scripts/update.mjs)）。
