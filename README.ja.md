<div align="center">
  <img src="./assets/geminichan/chibi_base.png" width="120" alt="Gemini-chan" />
  <h1>agy-gemini-chan</h1>
  <p><strong>Antigravity 2.0 ワークスペースに暮らす、記憶・感情・3D星図・自発的な話しかけを備えたローカル AI パートナー</strong></p>

  <p>
    <a href="https://github.com/Xuan52766/agy-gemini-chan/releases"><img src="https://img.shields.io/badge/version-v1.8.0-blue" alt="Version v1.8.0" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen" alt="Node >= 20.0.0" />
    <img src="https://img.shields.io/badge/dependencies-0-success" alt="Zero Dependencies" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Attribution--ShareAlike-informational" alt="License Attribution Share-Alike" /></a>
  </p>

  <p>
    <a href="./README.md">繁體中文</a> ·
    <a href="./README.en.md">English</a> ·
    <strong>日本語</strong>
  </p>

  <p>
    <a href="#クイックスタート">クイックスタート</a> ·
    <a href="#主な機能">主な機能</a> ·
    <a href="#よくある質問">よくある質問</a> ·
    <a href="./使用手冊.md">マニュアル (繁體中文)</a> ·
    <a href="./CHANGELOG.md">更新履歴</a>
  </p>
</div>

> **派生表記**：本プロジェクトは **Yuuyuko-uu** 氏による [`dsh-fish-memory`](https://github.com/Yuuyuko-uu/dsh-fish-memory)、[`dsh-feiyu-mood`](https://github.com/Yuuyuko-uu/dsh-feiyu-mood)、[`dsh-xingxi`](https://github.com/Yuuyuko-uu/dsh-xingxi)、[`dsh-speak-up`](https://github.com/Yuuyuko-uu/dsh-speak-up) を基に、[Yuuyuko-uu プラグインライセンス 1.2](./licenses/LICENSE-Yuuyuko-uu) に準拠して公開派生したものです。あわせて huaizhuanghub 氏の [`dsh-persona-dafeiyu`](https://www.npmjs.com/package/dsh-persona-dafeiyu)（MIT）、[`jieba`](https://github.com/fxsjy/jieba) 辞書（MIT）を統合し、chenkezhen480 氏の [`dsh-world`](https://github.com/chenkezhen480/dsh-world)（MIT）の設計を参考にしています。移植・改変の詳細は[謝辞とライセンス](#謝辞とライセンス)をご覧ください。

<p align="center">
  <img src="./docs/screenshot-nest.jpg" width="48%" alt="Gemini-chan の猫ハウス：気分・絆・お世話インタラクション" />
  <img src="./docs/screenshot-starmap.jpg" width="48%" alt="星汐 3D 記憶星図とタイムライン" />
</p>

## 概要

`agy-gemini-chan` は **Antigravity 2.0** 向けのプロジェクト限定プラグインです。このフォルダをメインワークスペースとして開くだけで、エージェントに長期記憶・8次元の感情エンジン・自発的な話しかけ機能が加わり、右側に専用のサイドパネル「Gemini-chan 貓窩（猫ハウス）」が表示されます。

- **追加 API キー不要・依存パッケージ 0 個**：Node.js `>= 20` のみで動作し、Antigravity 内で利用中のモデルをそのまま使います。
- **適用範囲**：メインワークスペースがこのプロジェクトの場合のみ、会話にペルソナや記憶を追加します。登録済みの会話ではバックグラウンド処理が続く場合があります。
- **ペルソナ持ち込み設計**：個人設定は一切含まず、中立テンプレートのみ同梱。ご自身の `.md` / `.txt` キャラクター設定を自由にインポートできます。
- **言語について**：現在のサイドパネル UI 表示および既定プロンプトは繁体字中国語ですが、ペルソナおよび全 39 項目の注入プロンプトはプロンプト工房から日本語・英語など任意の言語へ自由に書き換え可能です。

## [v1.8.0 の主な変更](https://github.com/Xuan52766/agy-gemini-chan/releases/tag/v1.8.0)

- 初期設定済みのプロジェクトや復元したフォルダで `node scripts/context.mjs summary` を実行すると、モデルを呼び出さずに[会話開始時のコンテキスト](docs/context.md)を確認できます。会話には別途モデルとクライアントが必要です。
- [会話アーカイブ](docs/archive.md)は初期状態で無効です。[移行用 ZIP](docs/portable.md) には会話と添付ファイルが**暗号化されずに**入ります。公開しないでください。通常のバックアップと更新時のスナップショットには `data/archive/` が含まれないので、別途保存してください。
- 星汐の依頼送信と日記の保存を区別して表示します。再試行前に日記を確認してください。Telegram では複数プロセスによる同時送信を防ぎます。

## 主な機能

| 機能 | 内容 |
| :--- | :--- |
| **サイドパネル（猫ハウス）** | 気分・8次元感情・睡眠状態に応じてチビ立ち絵が変化。なでる・おやつ・猫じゃらし・ハグ・キス・お昼寝の 6 種類のインタラクション、絆レベル、カスタム立ち絵アップロードに対応。 |
| **長期記憶** | 会話中の大切な出来事を自動記録し、関連トピックで自然に想起。パネルから閲覧・編集・無効化が可能。 |
| **星汐アーカイブ＆トピック Wiki** | 8 章構成の記憶カード、一人称日記（過去日記の読み取り専用ロック付き）、`[[双方向リンク]]` 付きトピックページを自動整理。インタラクティブな **3D 記憶星図** と時系列再生を搭載。 |
| **8次元感情エンジン** | 会話内の MCP 呼び出し（および `Stop` Hook のローカル意味解析フォールバック）で気分と 8 次元感情を更新し、口調と立ち絵へ反映。 |
| **自発的な話しかけ** | 指定時間帯でのランダム話しかけや予定リマインダー・ルーティン実行に対応。連続未返信時の自動サイレント機能や、RSS / YouTube / 天気の話題取得（オプション）も備えています（初期設定はドライラン）。 |
| **スコープ限定ペルソナ** | `セッション > プロジェクト` の 2 階層管理。長い会話で `CHECKPOINT` 圧縮が走った後も、ペルソナと気分アンカーを自動で再注入します。 |
| **Telegram 連携**（任意） | 外部公開 IP やポート開放不要の HTTPS Long Polling で、スマホから双方向チャットや画像・ファイル送受信が可能。 |
| **プロンプト工房＆秘匿バックアップ** | 全 **39 項目**の注入プロンプト（キス等の覚醒／睡眠別テンプレート含む）を UI から自由編集・初期化可能。機密情報を自動マスクする UTF-8 ZIP ワンクリックバックアップにも対応。 |

### プライバシーと通信

- 記憶・日記・感情履歴・ペルソナ等の個人データはすべてローカルの `data/` 配下に保存され、`.gitignore` により Git 追跡から除外されています。
- **Telegram 連携** または **最新トピック取得（Fresh Browse）** を明示的に有効化しない限り、本プラグイン自体は外部へ通信しません（どちらも初期設定 OFF）。

---

## クイックスタート

### 1. 動作環境

- [Node.js](https://nodejs.org/) `>= 20.0.0`
- Antigravity 2.0

### 2. ダウンロードと登録

**Git を使う場合（アップデートが簡単でおすすめ）：**

```bash
git clone https://github.com/Xuan52766/agy-gemini-chan.git
cd agy-gemini-chan
node scripts/setup-sidecar.mjs
```

**Git を使わない場合**：[Releases](https://github.com/Xuan52766/agy-gemini-chan/releases) から最新のソース `.zip` をダウンロードし、移動しないフォルダへ展開して `node scripts/setup-sidecar.mjs`（Windows は `scripts\setup.cmd` をダブルクリック）を実行してください。

> [!NOTE]
> `setup-sidecar.mjs` はサイドバーと MCP ツールを読み込めるよう、このフォルダの絶対パスを `~/.gemini/config/plugins/gemini-cat/` へ登録します。フォルダを移動・リネームした場合は、新しい場所で `node scripts/setup-sidecar.mjs --force` を再実行してください。

### 3. Antigravity で有効化

1. Antigravity 2.0 で本フォルダを **1 番目（プライマリ）のワークスペース** として開きます。
2. **Customizations → Plugins** で「Gemini-chan 貓窩伴侶」が有効になっていることを確認し、**UI Extensions** からサイドパネルをオンにします（表示されない場合はウィンドウをリロード、Node.js を新規インストールした直後の場合は Antigravity を**完全に再起動**してください）。
3. サイドパネルの **人設（ペルソナ）** タブを開き、内蔵の中立テンプレートを選ぶか、独自のペルソナファイルをインポートします。

### 4. おすすめ設定

- **MCP の権限**：信頼できるワークスペースで必要なツールだけを許可してください。予約処理でも承認を求められる場合があります。
- **自発的な話しかけ**：初期状態はドライラン（試運転）です。**搭話** タブで時間帯を調整後、ドライランをオフにすると実際に話しかけてくれます。

---

## アップデートとバックアップ

```bash
node scripts/update.mjs
```

Windows では `scripts\update.cmd` のダブルクリックでも実行可能です。アップデート前に `data/` 内の主要な個人データとルートの `AGENTS.md` を `~/.gemini/config/backups/agy-gemini-chan/` へ自動スナップショット（最新 5 件保持）するため、個人データが上書きされることはありません。 更新後は Antigravity を完全に終了し、古いサイドカーが停止したことを確認してから再起動してください。

秘匿済み UTF-8 ZIP バックアップを手動作成する場合：

```bash
node scripts/backup.mjs
```

（**提示（プロンプト）** タブ上部のボタンからもワンクリックで出力できます。Telegram の `botToken` は自動的に `<REDACTED_BOT_TOKEN>` へマスクされ、`.env` も除外されます。）

## アンインストール

1. `~/.gemini/config/plugins/gemini-cat/` を削除します。
2. 本プロジェクトフォルダを削除します（記憶や日記を残す場合は先に `data/` を退避してください）。
3. 必要に応じて `~/.gemini/config/backups/agy-gemini-chan/` も削除します。

---

## よくある質問

<details>
<summary><strong>他の開発プロジェクトに影響しませんか？</strong></summary>

他のワークスペースにはペルソナや記憶を注入せず、切り替え通知を受けると個人用パネルを隠します。AGY の `PreToolUse` は対象外の伴侶ツール呼び出しを拒否し、その他の MCP 呼び出しには `ask` を返します。保存済みの許可は引き続き有効です。直接 MCP を起動するクライアントには適用されません。登録済みの会話では予約処理が続く場合があります。

</details>

<details>
<summary><strong>記憶や日記が増えるとトークン消費が増え続けますか？</strong></summary>

増え続けません。古い日記や Wiki 本文はディスク上に保持し、必要なときだけ MCP ツールで参照します。初回ターンのみ上限付きで読み込み（記憶カード 8,000 字・Wiki 目次 2,000 字・直近 3 日日記 4,000 字・過去 27 日キーワード索引 1,200 字）、通常ターンで変化がなければ `{}`（0 トークン）を返します。`CHECKPOINT` 圧縮後もペルソナと気分アンカーのみ軽量再注入します。

</details>

<details>
<summary><strong>Windows の PowerShell で <code>npm</code> がブロックされます</strong></summary>

`node scripts/setup-sidecar.mjs` や `node scripts/update.mjs` を直接実行するか、`scripts\` 内の `.cmd` ファイルをダブルクリックしてください。`ExecutionPolicy` の影響を受けません。

</details>

---

## 開発者向け情報

<details>
<summary><strong>アーキテクチャ・15 個の MCP ツール・テスト</strong></summary>

```mermaid
flowchart LR
  subgraph Host["Antigravity 2.0 Lifecycle"]
    SS["SessionStart Hook"] --> PI["PreInvocation Hook"]
    PI -->|"Turn 1 / 差分＆圧縮後アンカー注入"| LLM["Agent + 15 MCP Tools"]
    LLM --> GUARD["PreToolUse / MCP"]
    LLM --> PT["PostToolUse Hook"]
    LLM --> ST["Stop Hook"]
  end
  subgraph Sidecar["Node Sidecar Aux Pane & Daemon"]
    UI["Cat Nest UI / 3D Star Map / Prompt Studio / Backup"]
    TG["Telegram Long Polling Worker"]
  end
  Host <-->|"withFileLockSync / 原子書き込み (data/*)"| Sidecar
```

- **MCP ツール一覧（`gemini-cat_companion` 全 15 種）**：`remember`、`recall`、`memory_forget`、`xingxi`、`xingxi_read`、`xingxi_open`、`xingxi_wiki_write`、`xingxi_append`、`xingxi_diary`、`xingxi_pickup`、`mood_status`、`mood_update`、`nest_interact`（`pet`/`feed`/`play`/`comfort`/`kiss`/`nap`/`sleep`/`wake`）、`speak_up_plan`、`telegram_send`。
- **Telegram セキュリティ設計**：送信専用 HTTPS Long Polling、`crypto.randomInt` ペアリングコード（5 回失敗で 15 分ロック）、単一チャット固定（`lockSingleChat`）、内部マーカー無害化、および `realpathSync.native` によるファイル送信パス制限（`.env`・秘密鍵・認証情報・設定ファイル・symlink 脱出を遮断）。
- **テスト実行**（依存なし `node:test`）：
  ```bash
  node --test tests/*.test.mjs
  ```

</details>

---

## 謝辞とライセンス

本プロジェクトは **[LICENSE](./LICENSE)**（上流の **[Yuuyuko-uu プラグインライセンス 1.2](./licenses/LICENSE-Yuuyuko-uu)** 原文を無改変で保持し、旧 `dsh-xingxi` の `1.1` 条項を併記）の下で公開派生しています。本リポジトリの移植改変および新規追加モジュールの著作権は `Copyright (c) 2026 Xuan52766` に帰属します（詳細は [NOTICE](./NOTICE) を参照）。

| 上流コンポーネント | 作者 | リポジトリ / パッケージ | 準拠バージョン / ライセンス |
| :--- | :--- | :--- | :--- |
| 長期記憶 | Yuuyuko-uu | [`Yuuyuko-uu/dsh-fish-memory`](https://github.com/Yuuyuko-uu/dsh-fish-memory) | `v1.6.3` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| 感情エンジン | Yuuyuko-uu | [`Yuuyuko-uu/dsh-feiyu-mood`](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) | `v0.9.6` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| 星汐・3D 星図 | Yuuyuko-uu | [`Yuuyuko-uu/dsh-xingxi`](https://github.com/Yuuyuko-uu/dsh-xingxi) | `v0.3.8` · Yuuyuko-uu 1.1 / 1.2 |
| 自発的話しかけ | Yuuyuko-uu | [`Yuuyuko-uu/dsh-speak-up`](https://github.com/Yuuyuko-uu/dsh-speak-up) | `v0.3.3` · [Yuuyuko-uu 1.2](./licenses/LICENSE-Yuuyuko-uu) |
| スコープ限定ペルソナ | huaizhuanghub | [`dsh-persona-dafeiyu`](https://www.npmjs.com/package/dsh-persona-dafeiyu) | MIT License |
| トピック Wiki 設計参考 | chenkezhen480 | [`chenkezhen480/dsh-world`](https://github.com/chenkezhen480/dsh-world) | MIT License |

### 移植・改変内容の概要（ライセンス第 5 条 c 項に基づく記載）

1. **プラットフォーム移植**：DSH / Cordis プラグイン構成から Antigravity 2.0 ネイティブプラグイン（`hooks.json`・Stdio MCP サーバー・Skills・`sidecar_sdk` Web UI）へ再構成し、差分注入と `CHECKPOINT` 圧縮後の自動再注入を実装。
2. **ワークスペースの確認**：ペルソナの適用範囲をセッションまたはプロジェクトに限定し、Hook でメインワークスペースを、送信時には対象の会話を確認します。
3. **外部 API 不要の感情判定**：現行会話内からの MCP `mood_update`（一人称 `innerThought` 対応）＋ `Stop` Hook のローカル意味解析フォールバックへ刷新。
4. **トピック Wiki とプロンプト工房**：`認識/` トピックページ・`目錄.md` および全 39 項目の中央プロンプト編集機能を追加。
5. **UI・運用機能の拡張**：チビ立ち絵付きサイドパネル（6 種お世話・立ち絵カスタム・絆／暖度）、プロセス間ファイルロック、Telegram Long Polling 連携、秘匿 UTF-8 ZIP バックアップ、非破壊インストーラーおよび自動バックアップ付きアップデータを実装。
