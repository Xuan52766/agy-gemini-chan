# Gemini-chan 離線搬家

這是一份未加密的個人 ZIP，包含私人事件、附件、記憶、立繪與目前工作區的程式。只放在可信任的私人裝置。不要公開分享、上傳 GitHub 或用來回報問題。

## 先確認備份能用

1. 在新電腦建立一個空資料夾，完整解壓 ZIP，包含隱藏的 `.agents` 和 `.gitignore`。勿直接覆寫既有專案。
2. 如有 Node.js 20 以上，在解壓後的專案根目錄開啟終端機，執行 `node scripts/portable.mjs verify`。成功會列出已核對的檔案與對話數。這一步只讀取本機檔案，不需安裝 AGY、登入或連網。
3. 檢查通過後再使用。使用後資料會改變，日後核對原始包時應重新解壓到另一個空資料夾。

## 沒有 AGY 時

- 使用 `node scripts/context.mjs summary` 檢查新對話上下文。詳見[離線組裝新對話](context.md)。若只有舊版搬家包，需先取得包含此功能的程式版本。

- 用文字編輯器開啟 `data/archive/index.md`，各對話目錄下的 `chat.md` 可直接閱讀。附件在同目錄的 `attachments`。跨平台匯入優先使用 `messages.jsonl`，原始事件只供私人重建。
- 長期記憶位在 `data/fish-memory/store.json`，星汐記憶卡、主題頁、歷史摘錄與日記位在 `data/xingxi/`。人設、心情、貓窩與立繪分別位在 `data/persona/`、`data/mood/`、`data/nest/` 及 `assets/geminichan/`。
- 支援本機 MCP 的客戶端可用 Node.js 啟動 `mcp/server.mjs`，只對可信任的私人對話提供工具權限。此包不含模型、獨立聊天介面、AGY 或 Sidecar SDK。新平台仍須接上提示詞、工具、記錄與排程。

## 繼續用 AGY 時

依 README 在新位置安裝。先確認人設與舊資料，再自行啟用搭話、拾星及 Telegram。程式會保留歷史典藏但不會同步舊機器的工作區。若要接續典藏，建立新的專案對話後，依照 [典藏說明](archive.md) 使用該新 ID 啟用。不要把原機的 sessions.json 放回去。

## 下次重新打包

先在原專案執行 `node scripts/archive.mjs sync`，確認沒有缺失，再執行 `node scripts/portable.mjs pack "F:\Gemini-chan-Backups"`，可將參數改為其他可信任的專案外絕對路徑。每次建立新檔，旁邊的 .sha256 可用來比對傳輸前後的檔案。程式沿用專案內建的 ZIP 寫入器，未壓縮資料超過 1 GiB 會停止，避免產生不完整的 ZIP。請保留上次已驗證的版本。

本機搬家包和一般雲端備份分開。搬家包不收錄 Git 歷史、雲端備份技能、日誌、舊對話註冊、Telegram 設定或佇列、舊備份、其他工作自動化。Telegram 聊天及已典藏的附件仍會保留。原始對話可能含私人資訊或曾在聊天中貼出的憑證，無法保證去敏。
