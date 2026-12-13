/**
 * @fileoverview Single-source-of-truth full data backup & redacted ZIP archiver
 * for `agy-gemini-chan` (shared by CLI `scripts/backup.mjs`, Sidecar UI export,
 * and optional cloud-upload skills).
 *
 * Design principles:
 * - Zero external dependencies: uses Node's built-in `node:zlib` (`deflateRawSync`)
 *   with PKZIP 2.0 UTF-8 flag (bit 11) so Traditional Chinese filenames extract
 *   cleanly across Windows Explorer, macOS, and Linux.
 * - Secret safety: `data/telegram/config.json`'s `botToken` is redacted by default
 *   to `<REDACTED_BOT_TOKEN>` so exported archives are safe to upload to cloud storage.
 * - Clean exclusions: skips `.venv/`, `data/dict/`, `_備份/`, `*.bak-*`, `*.log`,
 *   `*.lock`, and `*.tmp-*` temporary files.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { deflateRawSync, crc32 as nativeCrc32 } from 'node:zlib';
import { getDataPaths, getProjectRoot, localDayKey, writeTextAtomic } from './storage.mjs';

const MAX_INLINE_BASE64_BYTES = 25 * 1024 * 1024;

const SKIP_DIR_NAMES = new Set(['dict', '.venv', '_備份', '_备份', 'backup', 'node_modules', '.git']);

function shouldSkipBackupFile(name) {
  return (
    name === '.env'
    || name.startsWith('.env.')
    || name.endsWith('.lock')
    || name.endsWith('.log')
    || name.endsWith('.tmp')
    || /\.tmp-[A-Za-z0-9_-]+$/.test(name)
    || /\.bak-[0-9T\-:Z.]+$/.test(name)
  );
}

// Pure-JS IEEE 802.3 CRC-32 fallback for Node 20 environments without zlib.crc32
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf) {
  if (typeof nativeCrc32 === 'function') {
    return nativeCrc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(ms = Date.now()) {
  const d = new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now());
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);
  return {
    dosTime: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    dosDate: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

/**
 * Builds a standard PKZIP 2.0 UTF-8 ZIP archive buffer in memory.
 * @param {Array<{ name: string, data: Buffer, mtimeMs?: number }>} entries
 * @returns {Buffer}
 */
export function buildZipBuffer(entries = []) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of entries) {
    const cleanName = String(item.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanName) continue;
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data ?? '');
    const crc = computeCrc32(rawBuf);

    let method = 0;
    let payload = rawBuf;
    if (rawBuf.length > 0) {
      const deflated = deflateRawSync(rawBuf, { level: 6 });
      if (deflated.length < rawBuf.length) {
        method = 8;
        payload = deflated;
      }
    }

    const { dosTime, dosDate } = toDosTimeDate(item.mtimeMs);
    const flags = 0x0800; // Bit 11: UTF-8 filename

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(flags, 6);
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(dosTime, 10);
    localHdr.writeUInt16LE(dosDate, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(payload.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, payload);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(flags, 8);
    centralHdr.writeUInt16LE(method, 10);
    centralHdr.writeUInt16LE(dosTime, 12);
    centralHdr.writeUInt16LE(dosDate, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(payload.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centralParts.length / 2, 8);
  eocd.writeUInt16LE(centralParts.length / 2, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function formatStamp(ms = Date.now()) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function formatHumanTime(ms = Date.now()) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Returns the default out-of-repo backup directory sibling to the project root
 * (e.g. `F:/antigravity_lab/gemini_cat_backups`) so backups never pollute Git status.
 */
export function getDefaultBackupBaseDir(root = getProjectRoot()) {
  const absRoot = resolve(root);
  return join(dirname(absRoot), `${basename(absRoot)}_backups`);
}

/**
 * Collects all personal companion data files + plugin rules/skills, excluding
 * virtualenvs, old `.bak-*` snapshots, logs, temp files, and tracked `data/dict/`.
 */
export function collectBackupEntries(root = getProjectRoot(), { redactSecrets = true } = {}) {
  const { dataDir } = getDataPaths(root);
  const entries = [];
  const stats = {
    totalFiles: 0,
    totalRawBytes: 0,
    diaries: 0,
    rawDialogues: 0,
    wikiPages: 0,
    wikiHistory: 0,
    telegramRedacted: false,
  };

  const walk = (absDir, relBase) => {
    if (!existsSync(absDir)) return;
    let items = [];
    try {
      items = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of items) {
      if (ent.isDirectory()) {
        if (relBase === 'data' && ent.name.toLowerCase() === 'archive') continue;
        if (SKIP_DIR_NAMES.has(ent.name)) continue;
        walk(join(absDir, ent.name), `${relBase}/${ent.name}`);
      } else if (ent.isFile()) {
        if (shouldSkipBackupFile(ent.name)) continue;
        const fullPath = join(absDir, ent.name);
        const relPath = `${relBase}/${ent.name}`;
        let buf;
        let mtimeMs = Date.now();
        try {
          buf = readFileSync(fullPath);
          mtimeMs = statSync(fullPath).mtimeMs || mtimeMs;
        } catch {
          continue;
        }

        if (redactSecrets !== false && relPath === 'data/telegram/config.json') {
          try {
            const parsed = JSON.parse(buf.toString('utf8'));
            if (parsed && typeof parsed === 'object' && parsed.botToken) {
              parsed.botToken = '<REDACTED_BOT_TOKEN>';
              buf = Buffer.from(JSON.stringify(parsed, null, 2) + '\n', 'utf8');
              stats.telegramRedacted = true;
            }
          } catch {
            // Keep original bytes if config JSON is malformed
          }
        }

        entries.push({ name: relPath, data: buf, mtimeMs });
        stats.totalFiles++;
        stats.totalRawBytes += buf.length;
        if (relPath.startsWith('data/xingxi/日記/') && ent.name.endsWith('.md')) stats.diaries++;
        else if (relPath.startsWith('data/xingxi/原始對話/') && ent.name.endsWith('.txt')) stats.rawDialogues++;
        else if (relPath.startsWith('data/xingxi/認識/.history/') && ent.name.endsWith('.md')) stats.wikiHistory++;
        else if (relPath.startsWith('data/xingxi/認識/') && ent.name.endsWith('.md')) stats.wikiPages++;
      }
    }
  };

  walk(dataDir, 'data');

  const extraProjectFiles = [
    'AGENTS.md',
    '.agents/plugins/gemini-cat/rules/AGENTS.md',
    '.agents/plugins/gemini-cat/skills/cat-nest/SKILL.md',
    '.agents/plugins/gemini-cat/skills/xingxi/SKILL.md',
  ];
  for (const rel of extraProjectFiles) {
    const abs = join(root, rel);
    if (!existsSync(abs)) continue;
    try {
      const buf = readFileSync(abs);
      const mtimeMs = statSync(abs).mtimeMs || Date.now();
      entries.push({ name: rel, data: buf, mtimeMs });
      stats.totalFiles++;
      stats.totalRawBytes += buf.length;
    } catch {
      // Skip unreadable optional file
    }
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { entries, stats };
}

export function buildBackupManifest({ stats, zipName, now = Date.now(), redactSecrets = true } = {}) {
  const redactLine = redactSecrets !== false
    ? '- **已去敏**：`data/telegram/config.json` 內的 `botToken` 已替換為 `<REDACTED_BOT_TOKEN>`，還原時需重新貼回你的機器人 Token。'
    : '- **未去敏**：保留原始 `data/telegram/config.json`（僅限本機私人保管，請勿公開分享）。';

  return [
    '# Gemini-chan（agy-gemini-chan）資料備份清單',
    '',
    `- 備份時間：${formatHumanTime(now)}`,
    `- 納入檔案數：${stats?.totalFiles || 0} 份（打包檔名：\`${zipName || 'gemini_cat_backup.zip'}\`）`,
    '',
    '## 內容摘要',
    `- \`data/xingxi/\`：記憶卡、排程與水位設定、日記（${stats?.diaries || 0} 天）、主題認識頁（${stats?.wikiPages || 0} 頁，含 ${stats?.wikiHistory || 0} 份 \`.history/\` 快照）、原始對話（${stats?.rawDialogues || 0} 天）`,
    '- `data/fish-memory/`、`data/mood/`、`data/nest/`、`data/persona/`（含自訂提示詞）、`data/speak-up/`、`data/telegram/`、`data/runtime/sessions.json`、`data/youtube-duty/sessions.json`',
    '- 專案／插件規則與技能檔（`AGENTS.md`、`SKILL.md`）',
    '',
    '## 安全與排除說明',
    redactLine,
    '- 私人對話典藏 `data/archive/` 不包含在此 ZIP，請另行離線保存。',
    '- **已自動排除**：`*.bak-*` 舊快照、`data/xingxi/_備份/`、`data/dict/`（Git 已追蹤詞庫）、`*.log`、`*.lock`、`*.tmp-*`、`data/youtube-duty/.venv/`（Python 虛擬環境）。',
    '',
    '## 還原方式',
    `下載或複製 \`${zipName || 'gemini_cat_backup.zip'}\` 解壓覆蓋回專案根目錄（保留內部 \`data/\` 路徑），補回 Telegram \`botToken\` 後重跑 \`node scripts/setup-sidecar.mjs\` 即可。`,
    '',
  ].join('\n');
}

/**
 * Exports a complete, clean, redacted `.zip` backup archive (plus `BACKUP_MANIFEST.md`).
 * Used identically by Sidecar UI export, CLI `scripts/backup.mjs`, and cloud-upload skills.
 */
export function createBackupArchive(
  root = getProjectRoot(),
  {
    outDir = '',
    redactSecrets = true,
    writeToDisk = true,
    includeBase64 = false,
    now = Date.now(),
  } = {},
) {
  const { entries, stats } = collectBackupEntries(root, { redactSecrets });
  const day = localDayKey(now);
  const stamp = formatStamp(now);
  const zipName = `gemini_cat_backup_${day}_${stamp.slice(-6)}.zip`;
  const manifestText = buildBackupManifest({ stats, zipName, now, redactSecrets });
  const manifestBuf = Buffer.from(manifestText, 'utf8');

  const zipEntries = [
    { name: 'BACKUP_MANIFEST.md', data: manifestBuf, mtimeMs: now },
    ...entries,
  ];
  const zipBuf = buildZipBuffer(zipEntries);

  let backupDir = '';
  let zipPath = '';
  let manifestPath = '';
  if (writeToDisk !== false) {
    backupDir = outDir ? resolve(outDir) : join(getDefaultBackupBaseDir(root), `backup-${stamp}`);
    mkdirSync(backupDir, { recursive: true });
    zipPath = join(backupDir, zipName);
    manifestPath = join(backupDir, 'BACKUP_MANIFEST.md');
    writeFileSync(zipPath, zipBuf);
    writeTextAtomic(manifestPath, manifestText);
  }

  const memoryCardPath = join(getDataPaths(root).xingxiDir, '記憶卡.md');
  const canInline = Boolean(includeBase64 && zipBuf.length <= MAX_INLINE_BASE64_BYTES);

  return {
    ok: true,
    createdAt: now,
    backupDir,
    zipName,
    zipPath,
    manifestPath,
    memoryCardPath: existsSync(memoryCardPath) ? memoryCardPath : '',
    fileCount: stats.totalFiles,
    zipBytes: zipBuf.length,
    rawBytes: stats.totalRawBytes,
    redactSecrets: redactSecrets !== false,
    stats,
    ...(canInline ? { zipBase64: zipBuf.toString('base64') } : {}),
  };
}
