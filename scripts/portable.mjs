/**
 * 建立私人離線搬家包。與 scripts/backup.mjs（一般備份、雲端技能）完全分開。
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveDir, verifyArchive } from '../core/archive.mjs';
import { buildZipBuffer } from '../core/backup.mjs';
import { getDataPaths, getProjectRoot, withFileLockSync } from '../core/storage.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const json = obj => Buffer.from(JSON.stringify(obj, null, 2) + '\n', 'utf8');
const sourceDirs = ['core', 'scripts', 'hooks', 'mcp', 'sidecar', 'tests', 'docs', 'licenses',
  'assets/geminichan', '.agents/plugins/gemini-cat'];
const sourceFiles = ['package.json', '.gitignore', 'LICENSE', 'NOTICE', 'CHANGELOG.md',
  'README.md', 'README.en.md', 'README.ja.md', '使用手冊.md', 'AGENTS.md'];
const personalDirs = ['fish-memory', 'mood', 'nest', 'persona', 'speak-up', 'xingxi', 'dict'];

function checkPath(base, name) {
  let path = base;
  for (const part of name.split('/')) {
    if (!part || part === '.' || part === '..' || /[\\:\0]/.test(part)) throw new Error('invalid-path');
    path = join(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('linked-path');
  }
  return path;
}

function prepare(name, bytes) {
  // 僅修改搬家包內副本，避免新環境重播舊排程或沿用原宿主對話。
  if (!name.startsWith('data/') || !name.endsWith('.json') || name.startsWith('data/archive/')) return bytes;
  const value = JSON.parse(bytes.toString('utf8'));
  switch (name) {
    case 'data/fish-memory/store.json':
      if (!Array.isArray(value.memories)) throw new Error('invalid-memory');
      break;
    case 'data/persona/personas.json':
      value.disabledSessions = {};
      delete value.workspacePicks;
      break;
    case 'data/nest/state.json':
      value.pendingForChat = [];
      break;
    case 'data/mood/config.json':
      delete value.conversationId;
      break;
    case 'data/speak-up/config.json':
      value.enabled = false;
      value.targetConversations = [];
      if (value.freshBrowse) value.freshBrowse.enabled = false;
      break;
    case 'data/xingxi/config.json':
      value.autoScheduleEnabled = false;
      break;
    default: return bytes;
  }
  return json(value);
}

export function collectPortable(root = getProjectRoot()) {
  const dataDir = getDataPaths(root).dataDir;
  const archive = archiveDir(root);
  if (!existsSync(join(archive, 'manifest.json'))) throw new Error('no-archive');
  checkPath(dataDir, 'archive/manifest.json');
  return withFileLockSync(join(archive, 'manifest.json'), () => {
    const verified = verifyArchive(archive);
    if (verified.issues.length || verified.unavailable) throw new Error('incomplete-archive');
    const entries = [];
    const files = {};
    const sources = [];
    let total = 0;
    function add(name, data, mtimeMs) {
      total += data.length;
      // 沿用現有記憶體 ZIP 實作，過大時停止，避免產生截斷的 ZIP32。
      if (total > 1024 ** 3 || entries.length >= 65534) throw new Error('zip-limit');
      if (Object.hasOwn(files, name)) throw new Error('duplicate-path');
      files[name] = sha(data);
      entries.push({ name, data, mtimeMs });
    }
    function include(base, rel, required = false) {
      const path = checkPath(base, rel);
      if (!existsSync(path) && !required) return;
      const name = base === dataDir ? 'data/' + rel : rel;
      if (name === 'data/persona/session-picks.json' || /(^|\/)(?:\.env(?:\..*)?|\.git|node_modules|_備份|_备份)$|\.(?:log|lock|tmp|pem|key|pfx|p12)$|\.tmp-|\.bak-/i.test(name)) return;
      const stat = lstatSync(path);
      if (stat.isDirectory()) {
        for (const part of readdirSync(path).sort()) include(base, rel + '/' + part, true);
      } else if (stat.isFile()) {
        if (total + stat.size > 1024 ** 3) throw new Error('zip-limit');
        const bytes = readFileSync(path);
        sources.push({ path, size: stat.size, mtime: stat.mtimeMs });
        add(name, prepare(name, bytes), stat.mtimeMs);
      } else throw new Error('unexpected-source');
    }
    for (const rel of [...sourceFiles, ...sourceDirs]) include(root, rel);
    for (const rel of personalDirs) include(dataDir, rel);
    include(dataDir, 'runtime/prompts.json');
    for (const name of ['package.json', 'scripts/portable.mjs', 'core/archive.mjs',
      'data/fish-memory/store.json', 'data/persona/personas.json', 'data/xingxi/記憶卡.md']) {
      if (!files[name]) throw new Error('missing-required-file');
    }
    if (!files['data/speak-up/config.json']) add('data/speak-up/config.json', json({ enabled: false }));
    if (!files['data/xingxi/config.json']) add('data/xingxi/config.json', json({ autoScheduleEnabled: false }));

    // 依據清單收錄，忽略未登記的檔案、暫存檔和原機自動同步開關。
    include(dataDir, 'archive/manifest.json', true);
    include(dataDir, 'archive/index.md', true);
    const book = JSON.parse(readFileSync(join(archive, 'manifest.json'), 'utf8'));
    for (const [id, session] of Object.entries(book.sessions)) {
      for (const [file, digest] of Object.entries(session.files)) {
        const rel = 'archive/' + id + '/' + file;
        include(dataDir, rel, true);
        if (files['data/' + rel] !== digest) throw new Error('archive-changed');
      }
    }
    for (const source of sources) {
      const stat = lstatSync(source.path);
      if (source.size !== stat.size || source.mtime !== stat.mtimeMs) throw new Error('source-changed');
    }
    add('先讀我.txt', Buffer.from([
      'Gemini-chan 私人搬家包（明文，切勿公開）',
      '請完整解壓到新資料夾，避免覆蓋既有存檔。開啟 data/archive/index.md 閱讀聊天。',
      '驗證：在解壓資料夾執行 node scripts/portable.mjs verify，再開始使用。',
      '程式需 Node.js 20 以上。安裝前請看 docs/portable.md。只閱讀文字不需安裝 AGY。',
      '已停止主動搭話、定時拾星及典藏同步。未帶入 Telegram 設定與待發訊息。',
      '內含原始私人事件與附件，請妥善保管。', '',
    ].join('\r\n'), 'utf8'));
    const manifest = { version: 1, createdAt: new Date().toISOString(), sessions: verified.sessions, files };
    entries.push({ name: 'portable-manifest.json', data: json(manifest) });
    return entries;
  }, { staleMs: 120000 });
}

export function verifyPortable(root) {
  const manifest = JSON.parse(readFileSync(checkPath(root, 'portable-manifest.json'), 'utf8'));
  if (manifest.version !== 1 || !manifest.files?.['data/archive/manifest.json']) throw new Error('bad-manifest');
  for (const [name, digest] of Object.entries(manifest.files)) {
    if (sha(readFileSync(checkPath(root, name))) !== digest) throw new Error('checksum-mismatch');
  }
  const result = verifyArchive(join(root, 'data', 'archive'));
  if (result.sessions !== manifest.sessions || result.unavailable || result.issues.length) throw new Error('incomplete-archive');
  return { files: Object.keys(manifest.files).length, sessions: result.sessions, archiveFiles: result.checked };
}

export function pack(root, output) {
  if (!output || !isAbsolute(output)) throw new Error('absolute-output-required');
  const dir = resolve(output);
  function outside(path) {
    for (const parent of [root, getDataPaths(root).dataDir]) {
      const rel = relative(realpathSync(parent), path);
      if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) throw new Error('choose-external-folder');
    }
  }
  outside(dir);
  mkdirSync(dir, { recursive: true });
  outside(realpathSync(dir));
  const entries = collectPortable(root);
  const zip = buildZipBuffer(entries);
  const name = 'Gemini-chan-Portable-' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z-' + randomUUID().slice(0, 8) + '.zip';
  const path = join(dir, name);
  const digest = sha(zip);
  writeFileSync(path, zip, { flag: 'wx', mode: 0o600 });
  if (sha(readFileSync(path)) !== digest) throw new Error('write-check-failed');
  writeFileSync(path + '.sha256', digest + '  ' + name + '\n', { encoding: 'utf8', flag: 'wx' });
  return { name, files: entries.length, bytes: zip.length, sha256: digest };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [cmd, output] = process.argv.slice(2);
    const root = fileURLToPath(new URL('../', import.meta.url));
    if (cmd === 'verify') console.log(verifyPortable(root));
    else if (cmd === 'pack' && !process.env.GEMINI_CAT_DATA_DIR && !process.env.GEMINI_CAT_ROOT) {
      console.log(pack(root, output));
    } else throw new Error('usage');
  } catch (err) {
    console.error('搬家包操作失敗', err.code || (/^[a-z-]+$/.test(err.message) ? err.message : 'invalid-data'));
    process.exitCode = 1;
  }
}
