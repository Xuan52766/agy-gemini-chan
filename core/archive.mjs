/**
 * 私人對話典藏。只信任已註冊對話的標準路徑，不掃描其他工作區。
 * 原始事件保留完整位元組，通用格式只取可見文字與附件。
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canonicalSessionKey, getDataPaths, getProjectRoot, localClockDisplay, localDayKey,
  stripAntigravityWrappers, unwrapSidecarSystemEnvelope, withFileLockSync,
} from './storage.mjs';
import { getSessionsFilePath } from './sessions.mjs';
import { TELEGRAM_INCOMING_MARKER } from './markers.mjs';
import { extractTelegramCleanUserText } from './telegram.mjs';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const defaultBrain = join(homedir(), '.gemini', 'antigravity', 'brain');
export const archiveDir = root => join(getDataPaths(root).dataDir, 'archive');

function inside(base, path) {
  const rel = relative(base, path);
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

// 不跟隨輸出路徑內的 junction 或 symlink，避免將私人資料寫到其他位置。
function safe(dir, name) {
  const path = resolve(dir, name);
  if (!inside(dir, path)) throw new Error('invalid-path');
  let at = dir;
  for (const part of ['', ...relative(dir, path).split(sep)]) {
    at = join(at, part);
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('linked-path');
  }
  return path;
}

function save(dir, name, bytes) {
  const path = safe(dir, name);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.tmp-' + randomUUID();
  writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 });
  renameSync(tmp, path);
}

function sourceFile(base, path) {
  if (!inside(base, path) || !existsSync(path)) return false;
  return inside(realpathSync(base), realpathSync(path)) && statSync(path).isFile();
}

function getMedia(step, telegram) {
  const refs = (step.media || []).map(m => ({ uri: m.uri, mime: m.mime_type || '' }));
  // 模型產出的音檔有時只在 Markdown 出現，不跟隨外部專案或網路連結。
  if (step.type === 'PLANNER_RESPONSE') {
    for (const m of (step.content || '').matchAll(/\]\((file:\/\/\/[^)\r\n]+\.(?:wav|mp3|m4a|mp4|png|jpg|pdf|html))\)/gi)) {
      refs.push({ uri: m[1], link: true });
    }
  }
  if (telegram) {
    for (const m of telegram.split('\n夾帶檔案：\n')[1]?.matchAll(/^-.+ KB\) -> ([^\r\n]+)/gm) || []) {
      refs.push({ uri: m[1], inbox: true });
    }
  }
  return refs;
}

function parse(bytes, attach) {
  const rows = [];
  const stats = { events: 0, desktop: 0, telegram: 0, assistant: 0, characters: 0, over1200: 0,
    attachments: 0, unavailable: 0 };
  for (const line of new TextDecoder('utf-8', { fatal: true }).decode(bytes).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const step = JSON.parse(line);
    if (typeof step.type !== 'string') throw new Error('invalid-event');
    stats.events++;
    const raw = step.content || '';
    let role, source, content = '', telegram = '';
    if (step.type === 'USER_INPUT') {
      role = 'user';
      source = 'desktop';
      content = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(raw)?.[1]?.trim() ?? raw.trim();
    } else if (step.type === 'SYSTEM_MESSAGE' && step.source !== 'SYSTEM_SDK') {
      const text = unwrapSidecarSystemEnvelope(raw);
      if (!text.startsWith(TELEGRAM_INCOMING_MARKER)) continue;
      telegram = text;
      role = 'user';
      source = 'telegram';
      content = extractTelegramCleanUserText(text);
      if (content.startsWith('夾帶檔案：') && !text.includes('\n訊息內容：\n')) content = '';
    } else if (step.type === 'PLANNER_RESPONSE') {
      role = 'assistant';
      source = 'assistant';
      content = raw.trim();
    } else if (step.type === 'GENERIC' && step.media?.length) {
      role = source = 'tool';
    } else continue;
    const attachments = getMedia(step, telegram).map(attach).filter(Boolean);
    if (!content && !attachments.length && !telegram) continue;
    if (role !== 'tool') stats[source]++;
    stats.attachments += attachments.length;
    stats.unavailable += attachments.filter(a => !a.file).length;
    stats.characters += Array.from(content).length;
    if (content.length > 1200) stats.over1200++;
    rows.push({ timestamp: step.created_at || null, step: step.step_index ?? stats.events,
      role, source, content, attachments });
  }
  if (!stats.events) throw new Error('empty-source');
  return { rows, stats };
}

function markdown(id, rows) {
  const labels = { desktop: '你', telegram: '你（Telegram）', assistant: 'Gemini-chan', tool: '工具附件' };
  const out = ['# ' + id, '', '按原始事件順序排列。時間沿用來源檔的時區。', ''];
  for (const row of rows) {
    out.push('## ' + labels[row.source] + ' · ' + (row.timestamp || '時間未知'), '');
    if (row.content) out.push('    ' + row.content.replace(/\r\n?|\n/g, '\n    '), '');
    for (const a of row.attachments) out.push(a.file ? '[附件](' + a.file + ')' : '（附件未取得）', '');
  }
  return out.join('\n');
}

function capture(dir, entry, brain, inbox, previous, deep) {
  const id = canonicalSessionKey(entry.conversationId);
  const base = safe(brain, id);
  const path = join(base, '.system_generated', 'logs', 'transcript_full.jsonl');
  if (!entry.transcriptPath || relative(path, resolve(entry.transcriptPath)) !== '') throw new Error('path-mismatch');
  if (!sourceFile(base, path)) throw new Error('missing-source');
  const stat = statSync(path);
  const stamp = [stat.size, stat.mtimeMs].join('/');
  if (!deep && previous?.stamp === stamp && !previous.stats.unavailable) return previous;
  const bytes = readFileSync(path);
  const after = statSync(path);
  if (stat.size !== bytes.length || stat.mtimeMs !== after.mtimeMs) throw new Error('busy-source');
  const files = {};
  const put = (name, data) => {
    const digest = hash(data);
    const dest = safe(dir, name);
    if (!existsSync(dest) || hash(readFileSync(dest)) !== digest) save(dir, name, data);
    files[name] = digest;
  };
  const media = {};
  const { rows, stats } = parse(bytes, ref => {
    const key = hash(JSON.stringify(ref));
    const old = previous?.media[key];
    const prior = old?.file && safe(dir, old.file);
    if (prior && existsSync(prior) && (!deep || hash(readFileSync(prior)) === previous.files[old.file])) {
      files[old.file] = previous.files[old.file];
      return media[key] = old;
    }
    let p = ref.uri || '';
    if (p.startsWith('file:')) {
      const u = new URL(p);
      if (u.hostname) return { missing: true };
      p = fileURLToPath(u);
    }
    if (ref.link && !inside(base, p)) return null;
    if (!isAbsolute(p) || !sourceFile(ref.inbox ? inbox : base, p)) return { missing: true };
    const data = readFileSync(p);
    const ext = extname(p).toLowerCase();
    const file = 'attachments/' + hash(data) + (/\.(jpg|jpeg|png|gif|webp|pdf|mp3|mp4|m4a|wav|ogg|mov|txt)$/.test(ext) ? ext : '.bin');
    put(file, data);
    return media[key] = { file, mime: ref.mime || (ext === '.html' ? 'text/html' : ''), link: !!ref.link };
  });
  const original = 'transcript_full.jsonl';
  const oldPath = safe(dir, original);
  if (existsSync(oldPath)) {
    const old = readFileSync(oldPath);
    if (!bytes.subarray(0, old.length).equals(old)) {
      // 宿主壓縮或重寫時留存前版，拒絕用截斷內容取代較長的歷史。
      if (old.subarray(0, bytes.length).equals(bytes) || stats.events < previous?.stats.events) throw new Error('shorter-source');
      put('history/' + hash(old) + '.jsonl', old);
    }
  }
  for (const [name, digest] of Object.entries(previous?.files || {})) {
    if (name.startsWith('history/') || name.startsWith('attachments/')) files[name] ??= digest;
  }
  put(original, bytes);
  put('messages.jsonl', rows.map(r => JSON.stringify(r) + '\n').join(''));
  put('chat.md', markdown(id, rows));
  return { stamp, firstSeenAt: entry.firstSeenAt, stats, files, media };
}

export function archiveEnabled(root) {
  return existsSync(join(archiveDir(root), 'enabled.json'));
}

export function syncArchive({ root = getProjectRoot(), brain = defaultBrain, only, deep = false, enableFrom, excludeMissing } = {}) {
  const dir = archiveDir(root);
  const config = safe(dir, 'enabled.json');
  if (!enableFrom && !existsSync(config)) return null;
  return withFileLockSync(safe(dir, 'manifest.json'), () => {
    // 不使用面板最近 40 個對話的清單。
    const sessions = read(getSessionsFilePath(root)).sessions;
    const first = sessions.find(e => canonicalSessionKey(e.conversationId) === enableFrom);
    if (enableFrom && (!UUID.test(enableFrom) || !first?.firstSeenAt)) throw new Error('unknown-start');
    if (first && !existsSync(config)) save(dir, 'enabled.json', json({ since: first.firstSeenAt }));
    const settings = read(config);
    const { since, excluded = [] } = settings;
    if (!Array.isArray(excluded) || excluded.some(id => !UUID.test(id))) throw new Error('invalid-exclusions');
    if (!Number.isFinite(since) || (first && since !== first.firstSeenAt)) throw new Error('invalid-start');
    const path = safe(dir, 'manifest.json');
    const book = existsSync(path) ? read(path) : { version: 1, sessions: {}, issues: {} };
    if (book.version !== 1) throw new Error('unsupported-version');
    const issues = book.issues;
    if (excludeMissing !== undefined) {
      // 僅可忽略未曾保存、目前缺檔的來源，不刪除登錄或既有典藏。
      if (!UUID.test(excludeMissing) || book.sessions[excludeMissing] ||
        issues[excludeMissing] !== 'missing-source' ||
        existsSync(join(safe(brain, excludeMissing), '.system_generated', 'logs', 'transcript_full.jsonl'))) {
        throw new Error('not-missing');
      }
      excluded.push(excludeMissing);
      save(dir, 'enabled.json', json({ ...settings, excluded }));
    }
    for (const id of excluded) delete issues[id];
    let changed = 0;
    for (const entry of sessions) {
      const id = canonicalSessionKey(entry.conversationId);
      if (!UUID.test(id) || excluded.includes(id) || !(entry.firstSeenAt >= since) || (only && id !== canonicalSessionKey(only))) continue;
      try {
        const previous = book.sessions[id];
        const result = capture(safe(dir, id), entry, brain, join(getDataPaths(root).telegramDir, 'inbox'), previous, deep);
        if (previous !== result && JSON.stringify(previous) !== JSON.stringify(result)) {
          book.sessions[id] = result;
          changed++;
        }
        delete issues[id];
      } catch (err) {
        issues[id] = err.code || (['path-mismatch', 'missing-source', 'busy-source', 'shorter-source',
          'invalid-event', 'empty-source', 'linked-path'].includes(err.message) ? err.message : 'invalid-or-unreadable');
      }
    }
    const index = ['# Gemini-chan 私人對話典藏', '', '僅供私人保存，原始事件可能含敏感資料。請勿公開或上傳。', '',
      '| 首次登記（本機日期） | 對話 | 桌面輸入 | Telegram | 回覆片段 | 附件 |',
      '| --- | --- | ---: | ---: | ---: | ---: |'];
    for (const [id, e] of Object.entries(book.sessions).sort(([, a], [, b]) =>
      Number(!!(b.stats.desktop || b.stats.telegram)) - Number(!!(a.stats.desktop || a.stats.telegram)) ||
      a.firstSeenAt - b.firstSeenAt)) {
      const s = e.stats;
      const label = s.desktop || s.telegram ? '對話 ' : '無直接輸入 ';
      index.push('| ' + [localDayKey(e.firstSeenAt), '[' + label + id.slice(0, 8) + '](' + id + '/chat.md)',
        s.desktop, s.telegram, s.assistant, s.attachments].join(' | ') + ' |');
    }
    index.push('', '## 補存狀態', '', '未完成的來源數：' + Object.keys(issues).length, '');
    for (const [id, reason] of Object.entries(issues)) {
      index.push('- ' + id.slice(0, 8) + ' · ' + (reason === 'missing-source' ? '找不到原始對話檔' : reason));
    }
    index.push('', '## 如何搬移', '',
      '完整複製本資料夾。一般個人備份 ZIP 未包含本典藏。請另存人設、記憶、程式與自訂立繪。', '',
      '各對話的 chat.md 可直接閱讀，messages.jsonl 可匯入其他程式，attachments 存放附件。原始檔 transcript_full.jsonl 僅供私人復原。', '');
    save(dir, 'index.md', index.join('\n'));
    save(dir, 'manifest.json', json(book));
    return { changed, sessions: Object.keys(book.sessions).length, issues: Object.values(issues),
      currentIssue: only ? issues[canonicalSessionKey(only)] : undefined,
      unavailable: Object.values(book.sessions).reduce((n, s) => n + s.stats.unavailable, 0) };
  }, { timeoutMs: only ? 250 : 5000, staleMs: 120000 });
}

// 驗證與查詢只使用典藏檔，不依賴 AGY 或現行工作區的對話登錄。
export function verifyArchive(dir) {
  const book = read(safe(dir, 'manifest.json'));
  if (book.version !== 1 || !Object.keys(book.sessions).length) throw new Error('invalid-manifest');
  let checked = 0, unavailable = 0;
  for (const [id, session] of Object.entries(book.sessions)) {
    if (!UUID.test(id)) throw new Error('invalid-id');
    unavailable += session.stats.unavailable;
    for (const name of ['transcript_full.jsonl', 'messages.jsonl', 'chat.md']) {
      if (!session.files[name]) throw new Error('incomplete-manifest');
    }
    for (const [name, digest] of Object.entries(session.files)) {
      if (hash(readFileSync(safe(dir, id + '/' + name))) !== digest) throw new Error('checksum-mismatch');
      checked++;
    }
  }
  return { checked, unavailable, sessions: Object.keys(book.sessions).length, issues: Object.values(book.issues) };
}

export function auditArchive(root = getProjectRoot()) {
  const dir = archiveDir(root);
  const book = read(safe(dir, 'manifest.json'));
  const days = new Map();
  const totals = {};
  for (const [id, { stats }] of Object.entries(book.sessions)) {
    if (!UUID.test(id)) throw new Error('invalid-id');
    const group = stats.desktop || stats.telegram ? 'direct' : 'other';
    const counts = totals[group] ??= { sessions: 0, matched: 0, prefixOnly: 0, normalized: 0, unmatched: 0 };
    counts.sessions++;
    for (const [k, n] of Object.entries(stats)) counts[k] = (counts[k] || 0) + n;
    for (const line of readFileSync(safe(dir, id + '/messages.jsonl'), 'utf8').split('\n')) {
      if (!line) continue;
      const row = JSON.parse(line);
      if (!row.content || row.role === 'tool') continue;
      const t = Date.parse(row.timestamp);
      if (!Number.isFinite(t)) { counts.unmatched++; continue; }
      const day = localDayKey(t);
      if (!days.has(day)) {
        const file = join(getDataPaths(root).xingxiDir, '原始對話', day + '.txt');
        days.set(day, existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '');
      }
      const speaker = row.role === 'assistant' ? 'Gemini-chan' : row.source === 'telegram' ? '主人（Telegram）' : '主人';
      const prefix = '[' + localClockDisplay(t) + '] ' + speaker + '：';
      const text = row.content.replace(/\r\n/g, '\n');
      const raw = days.get(day);
      if (raw.includes(prefix + text)) counts.matched++;
      else if (text.length > 1200 && raw.includes(prefix + text.slice(0, 1200))) counts.prefixOnly++;
      else if (row.source === 'desktop' && stripAntigravityWrappers(text) &&
        raw.includes(prefix + stripAntigravityWrappers(text))) counts.normalized++;
      else counts.unmatched++;
    }
  }
  return totals;
}
