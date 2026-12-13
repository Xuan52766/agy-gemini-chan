/**
 * @fileoverview Long-term Memory Card + Daily Diary + Star Graph archive ported from `dsh-xingxi`.
 *
 * Structures:
 * - `記憶卡.md` (Single markdown file with 8 standard chapters 一..八)
 * - `日記/YYYY-MM-DD.md` (One file per calendar day)
 * - `.xingxi.json` ledger `{ "已整理到": "YYYY-MM-DD" }`
 *
 * Unlike `fish-memory`, Xingxi does NOT decay or delete memories: older stars dim slightly
 * visually in the Star Graph by age while staying readable forever.
 */

import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { isInternalPickupSkipText, TELEGRAM_INCOMING_MARKER, XINGXI_PICKUP_MARKER } from './markers.mjs';
import { listCoreMemoryAnchors, listMemoriesCreatedOnDay } from './memory.mjs';
import { listDayMoodTimeline } from './mood.mjs';
import { resolvePrompt } from './prompts.mjs';
import { listSessionTranscripts } from './sessions.mjs';
import {
  canonicalSessionKey,
  clampNum,
  getDataPaths,
  localClockDisplay,
  localDayKey,
  readJsonSafe,
  readTextSafe,
  stripAntigravityWrappers,
  unwrapSidecarSystemEnvelope,
  withFileLockSync,
  writeJsonAtomic,
  writeTextAtomic,
} from './storage.mjs';
import { extractTelegramCleanUserText } from './telegram.mjs';
import { isCommonWord, tokenize } from './tokenizer.mjs';
import {
  analyzeWikiGaps,
  buildWikiGapReport,
  computePageRelations,
  extractWikiLinks,
  getWikiDir,
  listWikiPages,
  normalizeTitleKey,
  renderWikiCatalogBlock,
  searchWikiPages,
  WIKI_DIR_NAME,
} from './xingxi-wiki.mjs';

export { XINGXI_PICKUP_MARKER };

export const DEFAULT_XINGXI_CONFIG = {
  autoScheduleEnabled: true,
  scheduleHour: 23,
  scheduleMinute: 30,
  scheduleMode: 'both', // 'both' | 'card_only' | 'diary_only'
  lastScheduledDate: '',
  lastScheduledAt: 0,
  lastStatus: '',
  logs: [],
};

export const CHAPTER_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八'];
export const NUMERAL_TO_INDEX = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8 };

export const CHAPTER_NAMES = [
  '我是誰',
  '我是怎麼說話的',
  '對方是誰',
  '我們怎麼走到今天的',
  '我們的約定',
  '難忘的時刻',
  '怎麼跟對方相處',
  '我們一起做的那些東西',
];

const CHAPTER_DESCRIPTIONS = [
  '這一章寫我是誰、性格底色與自己的樣子（整段自述）。',
  '說話的口氣、習慣稱呼、原句照抄與絕不說的話。',
  '對方的個性、喜好、生活習慣、身體與重要細節。',
  '關係是怎麼一步步走過來的，重要轉折與里程碑。',
  '我們之間說好、記住的約定與規矩。',
  '那些值得記一輩子的對話與瞬間。',
  '對方心情不好或平時相處時，什麼話有效、什麼是地雷。',
  '我們一起寫過的東西、做過的作品與共同記憶。',
];

function archiveFiles(root) {
  const { xingxiDir } = getDataPaths(root);
  const cardPath = existsSync(join(xingxiDir, '记忆卡.md')) && !existsSync(join(xingxiDir, '記憶卡.md'))
    ? join(xingxiDir, '记忆卡.md')
    : join(xingxiDir, '記憶卡.md');
  return {
    xingxiDir,
    cardPath,
    diaryDir: join(xingxiDir, '日記'),
    diaryDirCompat: join(xingxiDir, '日记'),
    wikiDir: join(xingxiDir, WIKI_DIR_NAME),
    rawDir: join(xingxiDir, '原始對話'),
    ledgerPath: join(xingxiDir, '.xingxi.json'),
    configPath: join(xingxiDir, 'config.json'),
  };
}

export function loadXingxiConfig(root) {
  const { xingxiDir, configPath } = archiveFiles(root);
  mkdirSync(xingxiDir, { recursive: true });
  const raw = readJsonSafe(configPath, null);
  if (!raw || typeof raw !== 'object') {
    const init = { ...DEFAULT_XINGXI_CONFIG };
    writeJsonAtomic(configPath, init);
    return init;
  }
  const clean = {
    autoScheduleEnabled: raw.autoScheduleEnabled !== false,
    scheduleHour: Math.round(clampNum(raw.scheduleHour, 0, 23, 23)),
    scheduleMinute: Math.round(clampNum(raw.scheduleMinute, 0, 59, 30)),
    scheduleMode: ['both', 'card_only', 'diary_only'].includes(raw.scheduleMode) ? raw.scheduleMode : 'both',
    lastScheduledDate: String(raw.lastScheduledDate || ''),
    lastScheduledAt: Number(raw.lastScheduledAt || 0),
    lastStatus: String(raw.lastStatus || ''),
    logs: Array.isArray(raw.logs) ? raw.logs.slice(-40) : [],
  };
  return clean;
}

export function saveXingxiConfig(patch = {}, root) {
  const { configPath } = archiveFiles(root);
  const prev = loadXingxiConfig(root);
  const merged = { ...prev, ...patch };
  // dsh-xingxi v0.2.4: only clear today's scheduled marker if hour/minute/mode actually changed
  const scheduleTouched =
    patch.scheduleHour !== undefined ||
    patch.scheduleMinute !== undefined ||
    patch.scheduleMode !== undefined;
  if (scheduleTouched && patch.lastScheduledDate === undefined) {
    const changed =
      Number(merged.scheduleHour) !== Number(prev.scheduleHour) ||
      Number(merged.scheduleMinute) !== Number(prev.scheduleMinute) ||
      String(merged.scheduleMode) !== String(prev.scheduleMode);
    if (changed && merged.lastScheduledDate === localDayKey()) {
      merged.lastScheduledDate = '';
    }
  }
  if (Array.isArray(merged.logs)) merged.logs = merged.logs.slice(-40);
  writeJsonAtomic(configPath, merged);
  return loadXingxiConfig(root);
}

function appendXingxiLog(cfg, text, now = Date.now()) {
  const logs = [...(cfg.logs || []), { at: now, time: localClockDisplay(now), text: String(text) }].slice(-40);
  cfg.logs = logs;
  cfg.lastStatus = String(text);
  return cfg;
}

/**
 * Ensures `記憶卡.md` exists with a clean 8-chapter scaffold (never overwrites user edits).
 */
export function ensureXingxiArchive(root) {
  const { xingxiDir, cardPath, diaryDir, ledgerPath } = archiveFiles(root);
  mkdirSync(xingxiDir, { recursive: true });
  mkdirSync(diaryDir, { recursive: true });
  if (!existsSync(cardPath)) {
    const lines = ['# 星汐記憶卡', ''];
    for (let i = 0; i < 8; i++) {
      lines.push(`## ${CHAPTER_NUMERALS[i]}｜${CHAPTER_NAMES[i]}`);
      lines.push(`> 這一章講什麼：${CHAPTER_DESCRIPTIONS[i]}`);
      lines.push('');
    }
    writeTextAtomic(cardPath, lines.join('\n'));
  }
  if (!existsSync(ledgerPath)) {
    withFileLockSync(ledgerPath, () => {
      if (!existsSync(ledgerPath)) writeJsonAtomic(ledgerPath, { 已整理到: '', updatedAt: new Date().toISOString() });
    });
  }
  return archiveFiles(root);
}

/**
 * Deduplication fingerprint matching `dsh-xingxi` rule: first 12 non-punctuation chars.
 */
function lineFingerprint(line) {
  const clean = String(line || '')
    .trim()
    .replace(/^[-*·\d.．、)①②③④⑤⑥⑦⑧⑨⑩\s]+/, '')
    .replace(/[\s，。、！？,.!?;；:：「」『』（）()*`"'～~—\-]/g, '');
  if (!clean) return '';
  return clean.slice(0, 12);
}

/**
 * Extracts `YYYY-MM-DD` or `--MM-DD` date from title/filename/body.
 */
export function detectDate(text) {
  if (!text) return '';
  const s = String(text);
  let m = /(\d{4})[-_.年/](\d{1,2})[-_.月/](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  m = /(?:^|[^\d])(\d{1,2})[-_.月/](\d{1,2})(?:[日號号]|[^\d]|$)/.exec(s);
  if (m) {
    const mo = Number(m[1]);
    const dy = Number(m[2]);
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      return `--${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`;
    }
  }
  return '';
}

function stripHeadingMarks(s) {
  return String(s || '').replace(/^#+\s*/, '').replace(/[*`>]/g, '').trim();
}

/**
 * Checks for duplicate chapter headers (`## 一｜` appearing twice) like `dsh-xingxi` `查重章`.
 */
export function checkDuplicateChapters(cardText) {
  const seen = new Map();
  const dups = [];
  for (const line of String(cardText || '').split(/\r?\n/)) {
    const m = /^##\s*([一二三四五六七八])\s*[、.．｜|·:：\-—]/.exec(line.trim());
    if (!m) continue;
    const ch = m[1];
    seen.set(ch, (seen.get(ch) || 0) + 1);
    if (seen.get(ch) === 2) dups.push(`第${ch}章`);
  }
  if (!dups.length) return '';
  return `⚠ 注意：記憶卡中 ${dups.join('、')} 出現了重複章節標題，建議整理合併。\n\n`;
}

const MAX_BACKUPS = 20;

function pruneBackups(filePath, limit = MAX_BACKUPS) {
  try {
    const dir = dirname(filePath);
    const base = `${basename(filePath)}.bak-`;
    const list = readdirSync(dir).filter((f) => f.startsWith(base)).sort();
    for (const stale of list.slice(0, Math.max(0, list.length - limit))) {
      try { rmSync(join(dir, stale)); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

function backupXingxiFile(filePath) {
  if (!existsSync(filePath)) return '';
  try {
    const bakName = `${filePath}.bak-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23)}`;
    copyFileSync(filePath, bakName);
    pruneBackups(filePath, MAX_BACKUPS);
    return basename(bakName);
  } catch {
    return '';
  }
}

export function listXingxiBackups(root) {
  const { xingxiDir, diaryDir, diaryDirCompat } = ensureXingxiArchive(root);
  const out = [];
  const collect = (dir, subdir = '') => {
    if (!existsSync(dir)) return;
    let entries = [];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      const m = /^(.+)\.bak-([0-9T\-:Z.]+)$/.exec(name);
      if (!m) continue;
      try {
        const st = statSync(join(dir, name));
        if (!st.isFile()) continue;
        out.push({
          backup: subdir ? `${subdir}/${name}` : name,
          file: m[1],
          time: m[2],
          size: st.size,
          subdir,
        });
      } catch { /* ignore */ }
    }
  };
  collect(xingxiDir, '');
  collect(diaryDir, '日記');
  if (existsSync(diaryDirCompat)) collect(diaryDirCompat, '日记');
  out.sort((a, b) => (a.time < b.time ? 1 : -1));
  return out;
}

export function restoreXingxiBackup(backupName, root) {
  const { xingxiDir, diaryDir, diaryDirCompat } = ensureXingxiArchive(root);
  const clean = String(backupName || '').trim();
  if (!clean || clean.includes('..') || clean.startsWith('/') || clean.startsWith('\\')) {
    return { ok: false, error: '備份檔名格式不合法。' };
  }
  const baseOnly = basename(clean);
  if (!/^(.+)\.bak-[0-9T\-:Z.]+$/.test(baseOnly)) {
    return { ok: false, error: '備份檔名格式不符。' };
  }
  const candidates = [
    join(xingxiDir, clean),
    join(xingxiDir, baseOnly),
    join(diaryDir, baseOnly),
    join(diaryDirCompat, baseOnly),
  ];
  const srcPath = candidates.find((p) => existsSync(p));
  if (!srcPath) return { ok: false, error: `找不到備份檔：${clean}` };
  const targetPath = srcPath.replace(/\.bak-[0-9T\-:Z.]+$/, '');
  if (!existsSync(targetPath)) return { ok: false, error: '原始檔案已不存在，無法直接還原。' };

  const savedCurrent = backupXingxiFile(targetPath);
  const content = readTextSafe(srcPath, '');
  writeTextAtomic(targetPath, content);
  return {
    ok: true,
    restoredFrom: baseOnly,
    file: basename(targetPath),
    savedCurrentAs: savedCurrent,
    bytes: Buffer.byteLength(content, 'utf-8'),
  };
}

function extractEventDate(star) {
  if (!star || star.kind !== 'card') return '';
  const lines = [String(star.title || ''), ...String(star.text || '').split(/\r?\n/)];
  const candidates = new Set();
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^(?:這一章講什麼|这一章讲什么)/.test(line)) continue;
    const m = /^(?:[-*]\s*)?(?:\*\*)?(20\d{2})-(\d{1,2})-(\d{1,2})(?:\*\*)?(?=\s|[：:，,、｜|—\-]|$)(.*)$/.exec(line);
    if (!m) continue;
    const tail = m[4] || '';
    if (/(?:到|至|[~～—–])\s*(?:20\d{2}[-/.年])?\d{1,2}[-/.月]\d{1,2}/.test(tail.slice(0, 32))) continue;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) continue;
    candidates.add(`${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  return candidates.size === 1 ? [...candidates][0] : '';
}

function parseMonthlyDiary(content, docName, fileDate) {
  const byDay = new Map();
  let year = '';
  for (const line of String(content || '').split(/\r?\n/)) {
    const ym = /^##\s+(\d{4})-(\d{2})\s*$/.exec(line);
    if (ym) {
      year = ym[1];
      continue;
    }
    const item = /^-\s*\*\*(\d{2})-(\d{2})([^*]*)\*\*\s*[：:]\s*(.*)$/.exec(line);
    if (!item) continue;
    if (!year && fileDate && fileDate.length >= 4) year = fileDate.slice(0, 4);
    const dateStr = year ? `${year}-${item[1]}-${item[2]}` : `--${item[1]}-${item[2]}`;
    const tail = (item[3] || '').trim();
    const isWeekday = /^\s*周[一二三四五六日天]\s*$|^\s*週[一二三四五六日天]\s*$/.test(item[3] || '');
    let star = byDay.get(dateStr);
    if (!star) {
      star = {
        id: '',
        kind: 'diary',
        chapter: 0,
        chapterName: '日記',
        title: `${item[1]}-${item[2]}${tail && isWeekday ? ` ${tail}` : ''}`,
        date: dateStr,
        doc: docName,
        text: '',
        subtitles: [],
      };
      byDay.set(dateStr, star);
    }
    const body = (item[4] || '').trim();
    if (tail && !isWeekday) {
      star.subtitles.push(tail);
      if (body) star.text += (star.text ? '\n\n' : '') + `【${tail}】${body}`;
    } else if (body) {
      star.text += (star.text ? '\n\n' : '') + body;
    }
  }
  return [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Parses one Markdown file into star nodes for the Constellation / Star Map UI.
 */
export function parseMarkdownToStars(filePath, relName) {
  let content = '';
  try {
    content = readFileSync(filePath, { encoding: 'utf-8' }).replace(/^\uFEFF/, '');
  } catch {
    return [];
  }
  const fileBase = basename(filePath, extname(filePath));
  const docName = relName || fileBase;
  const fileDate = detectDate(fileBase);

  const isMonthlyDiary = /^##\s+\d{4}-\d{2}\s*$/m.test(content) && /^-\s*\*\*\d{2}-\d{2}/m.test(content);
  const out = isMonthlyDiary ? parseMonthlyDiary(content, docName, fileDate) : [];

  if (!isMonthlyDiary) {
    const stars = [];
    let chapter = 0;
    let chapterName = '';
    let current = null;

    const flush = () => {
      if (!current) return;
      current.text = current.text.trim();
      if (current.isContainer) {
        const empty = !current.text;
        const introOnly = current.text.startsWith('>') && current.text.length < 110;
        if (empty || introOnly) {
          current = null;
          return;
        }
      }
      stars.push(current);
      current = null;
    };

    for (const line of content.split(/\r?\n/)) {
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      if (h) {
        const level = h[1].length;
        const title = stripHeadingMarks(h[2]);
        if (level === 1) continue;
        flush();
        const chMatch = /^([一二三四五六七八])\s*[、.．｜|·:：\-—]\s*(.*)$/.exec(title);
        if (chMatch) {
          chapter = NUMERAL_TO_INDEX[chMatch[1]] || 0;
          chapterName = chMatch[2] || CHAPTER_NAMES[chapter - 1] || '';
        }
        current = {
          id: '',
          kind: fileDate ? 'diary' : 'card',
          chapter,
          chapterName: chapterName || (fileDate ? '日記' : docName),
          title: chMatch ? (chMatch[2] || title) : title,
          date: fileDate,
          doc: docName,
          text: '',
          isContainer: Boolean(chMatch),
        };
        continue;
      }
      if (current && /^\s*>?\s*(?:這一章講什麼|这一章讲什么)/.test(line)) continue;
      if (current) current.text += line + '\n';
    }
    flush();

    if (!stars.length && content.trim()) {
      stars.push({
        id: '',
        kind: fileDate ? 'diary' : 'card',
        chapter: 0,
        chapterName: fileDate ? '日記' : '檔案',
        title: fileBase,
        date: fileDate,
        doc: docName,
        text: content.trim(),
      });
    }

    // Split bullet/numbered list items (except Chapter 1 prose self-description & diaries)
    for (const s of stars) {
      if (fileDate || Number(s.chapter) === 1) {
        out.push(s);
        continue;
      }
      const lines = String(s.text || '').split('\n');
      const starts = [];
      for (let i = 0; i < lines.length; i++) {
        if (/^\s*(-\s+|\*\*\d+[.．]|\d+[.．]\s)/.test(lines[i])) starts.push(i);
      }
      if (starts.length < 2) {
        out.push(s);
        continue;
      }
      const head = lines.slice(0, starts[0]).join('\n').trim();
      if (head.length > 40 && !head.startsWith('>')) {
        out.push({ ...s, text: head });
      }
      for (let j = 0; j < starts.length; j++) {
        const a = starts[j];
        const b = j + 1 < starts.length ? starts[j + 1] : lines.length;
        const chunk = lines.slice(a, b).join('\n').trim();
        if (chunk.length < 6) continue;
        const plain = chunk.replace(/^\s*(-\s+|\*\*\d+[.．]\s*|\d+[.．]\s*)/, '').replace(/[*_`>#]/g, '').trim();
        out.push({ ...s, title: plain.slice(0, 26) || s.title, text: chunk });
      }
    }
  }

  let fileMtimeMs = 0;
  try {
    fileMtimeMs = statSync(filePath).mtimeMs || 0;
  } catch { /* ignore */ }

  const inferStarTs = (star) => {
    const txt = `${star.title || ''}\n${star.text || ''}`;
    let m = /(\d{4})-(\d{2})-(\d{2})/.exec(txt);
    if (m) return { ts: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime(), explicit: true };
    m = /\*\*(\d{2})-(\d{2})/.exec(txt);
    if (m) {
      const y = new Date().getFullYear();
      return { ts: new Date(y, Number(m[1]) - 1, Number(m[2])).getTime(), explicit: true };
    }
    if (star.date) {
      const d = /(\d{4})-(\d{2})-(\d{2})/.exec(String(star.date));
      if (d) return { ts: new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3])).getTime(), explicit: true };
    }
    return { ts: fileMtimeMs || Date.now(), explicit: false };
  };

  let idx = 0;
  const now = Date.now();
  for (const star of out) {
    star.id = `star:${docName}#${idx}`;
    star.order = idx++;
    const evDate = star.kind === 'card' ? extractEventDate(star) : '';
    if (evDate) star.eventDate = evDate;
    const dStr = star.kind === 'card' ? (evDate || star.date || '') : (star.date || '');
    star.date = dStr;
    const inferred = inferStarTs(star);
    star.hasExplicitDate = inferred.explicit;
    star.ts = Number.isFinite(inferred.ts) && inferred.ts > 0 ? inferred.ts : now;
    const ageDays = Math.max(0, (now - star.ts) / 86400000);
    star.energy = Math.max(0.35, Math.min(1, 1 - ageDays / 180));
  }
  return out;
}

/**
 * Lists all readable archives in `data/xingxi/` (`card`, `diary`, optionally `原始對話/*.txt`).
 */
export function listXingxiFiles(root, { includeRaw = false, readOnly = false } = {}) {
  const { xingxiDir } = readOnly ? archiveFiles(root) : ensureXingxiArchive(root);
  const files = [];
  const visit = (dir, prefix = '') => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.') || /^(backup|_備份|_备份|node_modules)$/i.test(ent.name)) continue;
      if (ent.name.includes('.bak-')) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!prefix) visit(full, ent.name);
      } else if (ent.isFile()) {
        const ext = extname(ent.name).toLowerCase();
        const isRawDir = /^(?:原始對話|原始对话)$/i.test(prefix);
        if (ext === '.md' || (includeRaw && isRawDir && ext === '.txt')) {
          const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
          const text = readTextSafe(full, '');
          files.push({ name: rel, path: full, text });
        }
      }
    }
  };
  visit(xingxiDir);
  return files;
}

function charBigrams(text) {
  const clean = String(text || '').replace(/[\s\p{P}\p{S}]/gu, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i++) set.add(clean.slice(i, i + 2));
  return set;
}

const BRIDGE_SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-Hant', { granularity: 'word' })
  : null;

// Leading / trailing function characters that must never cap a bridge phrase
const BRIDGE_EDGE_STOP_CHARS = new Set([
  ...'的了地得著着過过在是有為为被把給给讓让將将從从到向往對对跟和與与及或也都很太最更就才會会要能可想敢應应須须該该不沒没無无非別别勿我你他她它咱這这那其此某各每誰谁哪啥怎麼么嗎吗呢吧啊喔哦呀啦嘛咧之於于以而但卻却若如雖虽因所又再已曾剛刚正先還还只僅仅並并既仍',
]);

// Conversational fillers, pronouns, time adverbs, and meta-words excluded as bridge labels
const BRIDGE_STOP_WORDS = new Set([
  '我們', '你們', '他們', '她們', '自己', '大家', '對方', '主人', '別人', '人家',
  '這個', '那個', '這些', '那些', '這裡', '那裡', '這樣', '那樣', '什麼', '怎麼', '為什麼', '哪裡', '哪個',
  '可以', '可能', '能夠', '應該', '必須', '需要', '想要', '希望', '願意', '打算', '準備', '開始', '繼續', '完成', '進行', '使用', '透過', '通過',
  '覺得', '感覺', '認為', '以為', '知道', '了解', '瞭解', '發現', '看到', '聽到', '想到', '記得', '忘記', '喜歡', '討厭', '害怕', '擔心',
  '因為', '所以', '但是', '可是', '不過', '然而', '雖然', '儘管', '如果', '要是', '假如', '只要', '只有', '除非', '無論', '不管', '而且', '並且', '以及', '或者', '還是', '同時', '另外', '此外', '其實', '原來', '本來', '原本', '結果', '最後', '終於', '總之', '反正', '甚至',
  '一直', '總是', '經常', '常常', '偶爾', '有時', '有時候', '每天', '每次', '平時', '平常', '通常', '一般', '大概', '也許', '確實', '真的', '非常', '特別', '比較', '稍微', '有點', '一點', '一些', '很多', '不少', '全部', '所有', '完全', '幾乎', '差不多', '直接', '馬上', '立刻', '趕快', '慢慢', '輕輕', '悄悄', '偷偷', '一起', '互相', '彼此', '單獨', '突然', '一半',
  '時候', '時間', '今天', '昨天', '明天', '隔天', '現在', '目前', '以前', '以後', '之前', '之後', '最近', '剛剛', '剛才', '後來', '當時', '當天', '那天', '這天', '早上', '上午', '中午', '下午', '晚上', '一次', '第一', '第一次', '第二次', '一下', '一會', '一個', '一種', '一件', '一條', '一句', '一段',
  '東西', '事情', '問題', '情況', '方式', '方法', '地方', '方面', '內容', '部分', '原因', '目的', '意思', '關係', '狀態', '模式', '規則', '習慣', '細節', '紀錄', '記錄', '對話', '聊天', '文字', '訊息', '回覆', '回應', '說話', '講話', '名字', '工具', '方案', '操作', '計算', '收尾', '共用', '主動', '回來', '回去', '出來', '進去', '起來', '下來', '放下', '啟用', '電子', '自稱',
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her', 'was', 'one', 'our', 'out', 'has', 'his', 'how', 'new', 'now', 'old', 'see', 'two', 'way', 'who', 'did', 'its', 'let', 'put', 'say', 'she', 'too', 'use', 'that', 'with', 'have', 'this', 'will', 'your', 'from', 'they', 'know', 'want', 'been', 'good', 'much', 'some', 'time', 'very', 'when', 'come', 'here', 'just', 'like', 'long', 'make', 'many', 'over', 'such', 'take', 'than', 'them', 'well', 'were', 'what', 'into', 'only', 'then', 'also', 'more', 'about', 'after', 'before', 'other', 'which', 'their', 'there', 'would', 'could', 'should', 'using', 'used', 'file', 'files', 'code', 'data', 'true', 'false', 'null', 'none', 'http', 'https', 'www', 'com', 'org', 'net', 'md', 'js', 'mjs', 'ts', 'json', 'html', 'css', 'txt', 'png', 'jpg', 'svg',
]);

function isCommonBridgeFiller(word) {
  return BRIDGE_STOP_WORDS.has(word) || isCommonWord(word);
}

function extractBridgeTerms(text) {
  const out = new Map(); // normalized key -> { display, isDict, isEn, isCompound }
  const clean = String(text || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/`([^`]+)`/g, ' $1 ')
    .replace(/[*_~>#\[\]()「」『』【】《》]/g, ' ');

  // 1. English / alphanumeric proper terms (preserve display casing, dedupe case-insensitively)
  for (const m of clean.matchAll(/\b[A-Za-z][A-Za-z0-9_-]{2,24}\b/g)) {
    const raw = m[0].replace(/^[-_]+|[-_]+$/g, '');
    if (raw.length < 3) continue;
    const lo = raw.toLowerCase();
    if (BRIDGE_STOP_WORDS.has(lo) || /^[0-9_-]+$/.test(lo)) continue;
    if (!out.has(lo)) {
      out.set(lo, { display: raw, isDict: true, isEn: true, isCompound: false });
    }
  }

  // 2. Chinese word segmentation (Intl.Segmenter + shared multilingual stopword filter + bounded proper-noun gluing)
  for (const run of clean.match(/[\u4e00-\u9fa5]+/g) || []) {
    const toks = BRIDGE_SEGMENTER
      ? [...BRIDGE_SEGMENTER.segment(run)].filter((x) => x.isWordLike).map((x) => x.segment)
      : [...run];

    for (const t of toks) {
      if (t.length < 2 || t.length > 6) continue;
      if (BRIDGE_EDGE_STOP_CHARS.has(t[0]) || BRIDGE_EDGE_STOP_CHARS.has(t[t.length - 1])) continue;
      if (isCommonBridgeFiller(t)) continue;
      out.set(t, { display: t, isDict: true, isEn: false, isCompound: false });
    }

    // Recover 2..4 char OOV proper nouns & compound concepts across adjacent content tokens
    // (e.g., 「貓」+「窩」->「貓窩」, 「小魚」+「乾」->「小魚乾」, 「星空」+「屋簷」->「星空屋簷」)
    for (let i = 0; i < toks.length; i++) {
      const first = toks[i];
      if (BRIDGE_STOP_WORDS.has(first) || BRIDGE_EDGE_STOP_CHARS.has(first[0])) continue;
      let buf = first;
      for (let j = i + 1; j < toks.length && j < i + 4; j++) {
        const next = toks[j];
        buf += next;
        if (buf.length > 4) break;
        if (buf.length < 2) continue;
        if (BRIDGE_STOP_WORDS.has(next) || BRIDGE_EDGE_STOP_CHARS.has(buf[buf.length - 1])) continue;
        let badInner = false;
        for (let k = i + 1; k < j; k++) {
          const mid = toks[k];
          if (mid.length >= 2 && isCommonBridgeFiller(mid)) {
            badInner = true;
            break;
          }
        }
        if (badInner) break;
        if (isCommonBridgeFiller(buf)) continue;
        if (!out.has(buf)) {
          out.set(buf, { display: buf, isDict: false, isEn: false, isCompound: true });
        }
      }
    }
  }
  return out;
}

function buildSharedBridges(stars, limit = 100) {
  const termIndex = new Map(); // key -> { display, idxs, isDict, isEn, isCompound }
  let cardCount = 0;

  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    if (s.kind !== 'card') continue;
    cardCount++;
    const terms = extractBridgeTerms(`${s.title || ''} ${s.text || ''}`);
    for (const [key, meta] of terms) {
      if (!termIndex.has(key)) {
        termIndex.set(key, { ...meta, key, idxs: [] });
      }
      termIndex.get(key).idxs.push(i);
    }
  }

  const totalCards = Math.max(2, cardCount);
  const maxDf = Math.max(5, Math.min(8, Math.ceil(cardCount * 0.16)));
  const candidates = [...termIndex.values()].filter((t) => t.idxs.length >= 2 && t.idxs.length <= maxDf);

  const scoreTerm = (t) => {
    const idf = Math.log((totalCards + 1) / (t.idxs.length + 0.5));
    const len = t.display.length;
    const lenBonus = t.isEn
      ? Math.min(1.65, 1.0 + len * 0.055)
      : len === 4 ? 1.55 : len === 3 ? 1.38 : len === 5 ? 1.45 : 1.0;
    const dictBonus = t.isDict ? 1.18 : 1.0;
    let innerPenalty = 1.0;
    if (!t.isEn && t.isCompound) {
      for (let c = 1; c < len - 1; c++) {
        if (BRIDGE_EDGE_STOP_CHARS.has(t.display[c])) innerPenalty *= len >= 4 ? 0.92 : 0.65;
      }
    }
    return idf * lenBonus * dictBonus * innerPenalty;
  };

  // Pick the single highest-value (and longest complete) shared term per star pair
  const pairBest = new Map();
  for (const t of candidates) {
    const sc = scoreTerm(t);
    for (let a = 0; a < t.idxs.length; a++) {
      for (let b = a + 1; b < t.idxs.length; b++) {
        const idxA = t.idxs[a];
        const idxB = t.idxs[b];
        const pairKey = `${idxA}-${idxB}`;
        const cur = pairBest.get(pairKey);
        if (!cur) {
          pairBest.set(pairKey, { idxA, idxB, label: t.display, score: sc });
        } else if (t.display.includes(cur.label) && t.display.length > cur.label.length && sc >= cur.score * 0.75) {
          pairBest.set(pairKey, { idxA, idxB, label: t.display, score: sc });
        } else if (cur.label.includes(t.display) && cur.label.length > t.display.length) {
          // Keep the longer complete phrase
        } else if (sc > cur.score) {
          pairBest.set(pairKey, { idxA, idxB, label: t.display, score: sc });
        }
      }
    }
  }

  return [...pairBest.values()]
    .sort((x, y) => y.score - x.score || x.idxA - y.idxA || x.idxB - y.idxB)
    .slice(0, limit)
    .map((p) => ({
      source: stars[p.idxA].id,
      target: stars[p.idxB].id,
      kind: 'bridge',
      label: p.label,
      weight: 0.55,
    }));
}

/**
 * Builds the Star Graph (`stars` + `links`) for the Sidecar Star Map visualization.
 */
export function buildStarGraph(root) {
  const { xingxiDir, ledgerPath } = ensureXingxiArchive(root);
  const files = listXingxiFiles(root, { includeRaw: false });
  const stars = [];
  for (const f of files) {
    if (/^(?:認識|认识)\//i.test(f.name)) continue;
    stars.push(...parseMarkdownToStars(f.path, f.name.replace(/\.md$/i, '')));
  }

  // Anchor undated foundation card stars (e.g. Ch.1 / Ch.2 quotes & style rules) to the archive's
  // earliest explicit date so editing `記憶卡.md` on a later day never teleports old stars to today.
  let originTs = 0;
  for (const s of stars) {
    if (s.hasExplicitDate && Number.isFinite(s.ts) && s.ts > 0) {
      if (!originTs || s.ts < originTs) originTs = s.ts;
    }
  }
  if (originTs > 0) {
    for (const s of stars) {
      if (s.kind === 'card' && !s.hasExplicitDate) {
        s.ts = originTs;
      }
    }
  }

  // Topic Wiki pages (`認識/*.md`, excluding `目錄.md`) become first-class `kind: 'wiki'` stars
  // anchored to their stable birth timestamp (`createdMs`, preserved via `.history/` snapshots)
  const allWikiPages = listWikiPages(root);
  const wikiStars = [];
  const wikiIdByKey = new Map();
  const now = Date.now();
  for (const p of allWikiPages) {
    if (p.isCatalog) continue;
    const id = `wiki:${p.key}`;
    const ts = p.createdMs || p.mtimeMs || now;
    const energyRefTs = p.mtimeMs || ts;
    const ageDays = Math.max(0, (now - energyRefTs) / 86400000);
    const star = {
      id,
      kind: 'wiki',
      chapter: 0,
      chapterName: '主題認識頁',
      title: p.title,
      date: '',
      doc: p.relPath,
      text: p.content,
      order: wikiStars.length,
      ts,
      energy: Math.max(0.45, Math.min(1, 1 - ageDays / 180)),
      linksCount: (p.links || []).length,
    };
    stars.push(star);
    wikiStars.push(star);
    wikiIdByKey.set(p.key, { id, title: p.title });
  }

  const links = [];
  const seenEdge = new Set();
  const pushEdge = (a, b, kind, weight, extra = {}) => {
    if (!a || !b || a === b) return;
    const key = a < b ? `${a}|${b}|${kind}` : `${b}|${a}|${kind}`;
    if (seenEdge.has(key)) return;
    seenEdge.add(key);
    links.push({ source: a, target: b, kind, weight, ...extra });
  };

  // 0. True semantic `[[Wiki]]` bidirectional links (highest priority, never truncated)
  if (wikiIdByKey.size > 0) {
    for (const s of stars) {
      const refs = extractWikiLinks(`${s.title || ''}\n${s.text || ''}`, s.kind === 'wiki' ? s.title : '');
      for (const rawTarget of refs) {
        const hit = wikiIdByKey.get(normalizeTitleKey(rawTarget));
        if (hit && hit.id !== s.id) {
          pushEdge(s.id, hit.id, 'wiki-link', 0.95, { label: hit.title });
        }
      }
    }
  }

  // 1. Same chapter chain (`dsh-xingxi` 造線)
  const byChapter = new Map();
  for (const s of stars) {
    if (s.kind !== 'card' || !s.chapter) continue;
    if (!byChapter.has(s.chapter)) byChapter.set(s.chapter, []);
    byChapter.get(s.chapter).push(s);
  }
  for (const group of byChapter.values()) {
    group.sort((x, y) => x.order - y.order);
    for (let i = 1; i < group.length; i++) {
      pushEdge(group[i - 1].id, group[i].id, 'chapter', 0.72);
    }
  }

  // 2. Chronological diary chain
  const diaries = stars
    .filter((s) => s.kind === 'diary' && /^\d{4}-\d{2}-\d{2}$/.test(s.date || ''))
    .sort((x, y) => (x.date < y.date ? -1 : 1));
  for (let i = 1; i < diaries.length; i++) {
    pushEdge(diaries[i - 1].id, diaries[i].id, 'day', 0.68);
  }

  // 3. Date mention links (`MM-DD` -> diary star)
  const diaryByMmDd = new Map(diaries.map((s) => [s.date.slice(5), s.id]));
  for (const s of stars) {
    if (!s.text) continue;
    const mentioned = new Set();
    for (const m of s.text.matchAll(/(\d{2})-(\d{2})(?!\d)/g)) mentioned.add(`${m[1]}-${m[2]}`);
    let count = 0;
    for (const mmdd of mentioned) {
      if (count >= 4) break;
      const targetId = diaryByMmDd.get(mmdd);
      if (targetId && targetId !== s.id) {
        pushEdge(s.id, targetId, 'ref', 0.65);
        count++;
      }
    }
  }

  // 4. Shared rare term bridges (`造共享橋`, upstream cap = 400)
  const bridges = buildSharedBridges(stars, 400, root);
  for (const br of bridges) {
    pushEdge(br.source, br.target, 'bridge', br.weight, { label: br.label });
  }

  // 5. Bigram similarity (`>= 8` overlap and `>= 0.2`, top 2 per star)
  const rich = stars.filter((s) => s.text && s.text.length >= 24);
  const bgMap = new Map(rich.map((s) => [s.id, charBigrams(`${s.title} ${s.text}`)]));
  const simTop = new Map();
  for (let i = 0; i < rich.length; i++) {
    const ba = bgMap.get(rich[i].id);
    if (!ba.size) continue;
    for (let j = i + 1; j < rich.length; j++) {
      const bb = bgMap.get(rich[j].id);
      if (!bb.size) continue;
      let inter = 0;
      for (const g of ba) if (bb.has(g)) inter++;
      if (inter < 8) continue;
      const ratio = inter / Math.min(ba.size, bb.size);
      if (ratio < 0.2) continue;
      for (const [x, y] of [[rich[i].id, rich[j].id], [rich[j].id, rich[i].id]]) {
        if (!simTop.has(x)) simTop.set(x, []);
        simTop.get(x).push({ id: y, ratio });
      }
    }
  }
  for (const [id, list] of simTop) {
    list.sort((a, b) => b.ratio - a.ratio);
    for (const item of list.slice(0, 2)) {
      pushEdge(id, item.id, 'similar', Math.min(0.95, item.ratio));
    }
  }

  diaries.forEach((s, i) => {
    s.diarySeq = i;
  });

  const ledger = syncLedgerWithRealDiaries(root);
  const wikiLinksCount = links.filter((l) => l.kind === 'wiki-link').length;
  return {
    xingxiDir,
    ledger,
    fileCount: files.length,
    stars,
    links: links.slice(0, 1200),
    bridges,
    stats: {
      stars: stars.length,
      cards: stars.filter((s) => s.kind === 'card').length,
      diaries: diaries.length,
      wikis: wikiStars.length,
      wikiLinks: wikiLinksCount,
      links: links.length,
      firstDay: diaries.length ? diaries[0].date : '',
      lastDay: diaries.length ? diaries[diaries.length - 1].date : '',
    },
    chapters: CHAPTER_NAMES.map((name, idx) => ({
      index: idx + 1,
      numeral: CHAPTER_NUMERALS[idx],
      name,
      count: stars.filter((s) => s.chapter === idx + 1).length,
    })),
  };
}

/**
 * Full-read of `記憶卡.md` (mirrors `xingxi` tool).
 */
export function readMemoryCard(root) {
  const { cardPath } = ensureXingxiArchive(root);
  const raw = readTextSafe(cardPath, '');
  return {
    ok: true,
    path: cardPath,
    text: checkDuplicateChapters(raw) + raw,
  };
}

/**
 * Search across `記憶卡.md`, `認識/*.md`, `日記/*.md`, and `原始對話/*.txt` (mirrors `xingxi_read` tool).
 * Defaults to a compact 2,000-char page with explicit `offset` / `truncated` / `nextOffset` reporting,
 * optional `kind` filtering (`all` | `wiki` | `diary` | `card` | `raw`), and zero-hit literal-match guidance.
 */
export function searchXingxiArchive({ keyword = '', date = '', file = '', kind = 'all', maxChars = 2000, offset = 0 } = {}, root) {
  const files = listXingxiFiles(root, { includeRaw: true });
  const limit = Math.max(200, Math.min(20000, Number(maxChars) || 2000));
  const safeOffset = Math.max(0, Math.round(Number(offset) || 0));
  const k = String(keyword || '').trim();
  const d = String(date || '').trim();
  const fName = String(file || '').trim();
  const rawKind = String(kind || 'all').trim().toLowerCase();
  const effectiveKind = ['wiki', 'diary', 'card', 'raw'].includes(rawKind) ? rawKind : 'all';

  const pageText = (fullText) => {
    const totalChars = fullText.length;
    const slice = fullText.slice(safeOffset, safeOffset + limit);
    const nextOffset = (safeOffset + slice.length) < totalChars ? (safeOffset + slice.length) : null;
    const truncated = nextOffset !== null;
    const text = truncated
      ? `${slice}\n\n…（共 ${totalChars} 字，尚餘 ${totalChars - nextOffset} 字，可帶 \`offset: ${nextOffset}\` 繼續翻頁）`
      : slice;
    return { ok: true, text, totalChars, offset: safeOffset, truncated, nextOffset };
  };

  const diaryFiles = files.filter((x) => /^(?:日記|日记)\//.test(x.name));
  const wikiFiles = files.filter((x) => /^(?:認識|认识)\//.test(x.name));
  const rawFiles = files.filter((x) => /^(?:原始對話|原始对话)\//.test(x.name));
  const otherFiles = files.filter((x) => !/^(?:日記|日记|認識|认识|原始對話|原始对话)\//.test(x.name) && !/記憶卡|记忆卡/.test(x.name));

  const diaryDates = diaryFiles
    .map((f) => detectDate(f.name))
    .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))
    .sort();
  const rawDates = rawFiles
    .map((f) => detectDate(f.name))
    .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))
    .sort();

  if (!k && !d && !fName) {
    if (effectiveKind === 'wiki') {
      const pages = listWikiPages(root);
      const topicPages = pages.filter((p) => !p.isCatalog);
      if (!topicPages.length) {
        return pageText('目前尚無主題認識頁；可於對話中或整理時用 `xingxi_wiki_write` 新開主題頁並維護 `目錄`。');
      }
      const lines = [
        `主題認識頁共 ${topicPages.length} 頁（用 \`xingxi_open({ title })\` 開啟全文與雙向連結）：`,
        '',
        ...topicPages.map((p) => `- [[${p.title}]]（${p.chars} 字${p.links.length ? `｜連結：${p.links.slice(0, 4).map((l) => `[[${l}]]`).join('、')}` : ''}）`),
      ];
      return pageText(lines.join('\n'));
    }
    const card = files.find((x) => /記憶卡|记忆卡/.test(x.name));
    const lines = [`檔案共有 ${files.length} 個檔案：`, ''];
    if (card) lines.push(`· ${card.name}（${card.text.length} 字）`);
    if (wikiFiles.length) {
      lines.push(`· 主題認識頁 ${wikiFiles.length} 份（用 \`xingxi_open\` 按標題翻閱，或 \`kind: "wiki"\` 列出）`);
    }
    for (const o of otherFiles) lines.push(`· ${o.name}（${o.text.length} 字）`);
    if (diaryDates.length) {
      lines.push(`· 日記 ${diaryDates.length} 天：${diaryDates[0]} ~ ${diaryDates[diaryDates.length - 1]}`);
    } else {
      lines.push('· 日記：尚無日記');
    }
    if (rawDates.length) {
      lines.push(`· 原始對話 ${rawDates.length} 天：${rawDates[0]} ~ ${rawDates[rawDates.length - 1]}`);
    }
    lines.push('', '查詢方式：給 `keyword`（可搭配 `kind: "wiki"|"diary"|"card"|"raw"`）全文檢索、`date` 看該日日記、`file` 看指定檔案，或用 `xingxi_open` 翻閱認識頁。');
    return pageText(lines.join('\n'));
  }

  const selected = {
    all: files,
    diary: diaryFiles,
    raw: rawFiles,
    wiki: wikiFiles,
    card: files.filter(f => /^(?:記憶卡|记忆卡)\.md$/.test(f.name)),
  }[effectiveKind];
  if (d) {
    const fullDate = /^\d{4}-\d{2}-\d{2}$/.test(d);
    const shortD = fullDate ? d.slice(5) : d;
    const hits = selected.filter(x => x.name.includes(d));
    if (effectiveKind === 'all') hits.sort((a, b) => Number(diaryFiles.includes(b)) - Number(diaryFiles.includes(a)));
    if (hits.length) {
      const full = hits.slice(0, 3).map((x) => `【${x.name}】\n${x.text}`).join('\n\n');
      return pageText(full);
    }
    const inlineHits = [];
    for (const f of selected) {
      // 舊版月誌只寫 MM-DD，年份必須由月誌檔名確認。
      const sameMonth = fullDate && f.name.includes(d.slice(0, 7));
      const fLines = f.text.split(/\r?\n/);
      const block = [];
      let collecting = false;
      for (const l of fLines) {
        const t = l.trim();
        const isEntryStart = /^-\s*\*\*\d{2}-\d{2}/.test(t) || /^#{2,3}\s*\d{4}-\d{2}-\d{2}/.test(t);
        if (isEntryStart) collecting = t.includes(d) || (sameMonth && t.startsWith('- **' + shortD));
        if (collecting) block.push(l);
      }
      if (block.length) inlineHits.push(`【${f.name}】\n${block.join('\n')}`);
    }
    if (inlineHits.length) {
      return pageText(inlineHits.join('\n\n'));
    }
    return {
      ok: false,
      text: `${d} 沒有找到日記。現有範圍：${diaryDates.length ? `${diaryDates[0]} ~ ${diaryDates[diaryDates.length - 1]}` : '尚無日記'}`,
    };
  }

  if (fName && !k) {
    const hits = selected.filter((x) => x.name.includes(fName));
    if (!hits.length) return { ok: false, text: `找不到檔案：${fName}` };
    const full = hits.slice(0, 2).map((x) => `【${x.name}】\n${x.text}`).join('\n\n');
    return pageText(full);
  }

  const includeWiki = effectiveKind === 'all' || effectiveKind === 'wiki';
  const wikiHits = includeWiki
    ? searchWikiPages(root, k, { limit: 8, excerptChars: 180, includeRelations: true })
    : [];

  const scopeFiles = selected.filter(f => !/^(?:認識|认识)\//.test(f.name));

  const results = [];
  for (const f of scopeFiles) {
    const lines = f.text.split(/\r?\n/);
    let count = 0;
    const snippets = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].includes(k)) continue;
      count++;
      if (snippets.length < 2) {
        snippets.push(lines.slice(Math.max(0, i - 2), Math.min(lines.length, i + 4)).join('\n'));
      }
    }
    if (count > 0) results.push({ name: f.name, count, snippets });
  }

  if (!results.length && !wikiHits.length) {
    const checkedCount = (includeWiki ? wikiFiles.length : 0) + scopeFiles.length;
    return {
      ok: false,
      text: `照字面沒找到「${k}」（已檢查 ${checkedCount} 個檔案）。原文可能用了別的說法（如口語代稱或同義詞）：換個關鍵詞再搜，或看『認識/目錄』用 \`xingxi_open\` 翻相關主題頁，或帶 \`date\` 按日期翻那幾天的日記。`,
    };
  }

  results.sort((a, b) => b.count - a.count);
  const blocks = [];
  if (wikiHits.length) {
    blocks.push(
      `【主題認識頁命中 ${wikiHits.length} 頁（可用 \`xingxi_open\` 展開全文與雙向連結）】\n` +
      wikiHits.map((w) => {
        const rel = w.relations || {};
        const relTags = [];
        if (rel.links?.length) relTags.push(`連出：${rel.links.slice(0, 4).map((t) => `[[${t}]]`).join('、')}`);
        if (rel.linkedFrom?.length) relTags.push(`連入：${rel.linkedFrom.slice(0, 4).map((t) => `[[${t}]]`).join('、')}`);
        if (rel.missing?.length) relTags.push(`缺頁：${rel.missing.slice(0, 3).map((t) => `[[${t}]]`).join('、')}`);
        const relSuffix = relTags.length ? `\n  （${relTags.join('｜')}）` : '';
        return `- [[${w.title}]]（${w.chars} 字）：${w.excerpt}${relSuffix}`;
      }).join('\n'),
    );
  }
  if (results.length) {
    const total = results.reduce((s, r) => s + r.count, 0);
    blocks.push(`「${k}」在 ${results.length} 個檔案裡出現 ${total} 次：`);
    for (const r of results) {
      blocks.push(`【${r.name}】（${r.count} 處）\n${r.snippets.join('\n\n')}`);
    }
  }
  return pageText(blocks.join('\n\n'));
}

/**
 * Appends deduplicated entries to one chapter (`1..8` or numeral `'一'..'八'`) of `記憶卡.md`.
 */
export function appendToChapter(chapterSpec, content, root) {
  const { cardPath } = ensureXingxiArchive(root);
  const numIdx = CHAPTER_NUMERALS.indexOf(String(chapterSpec).trim()) + 1;
  const chapter = numIdx > 0 ? numIdx : Number(chapterSpec) || 0;
  if (chapter < 1 || chapter > 8) {
    return { ok: false, error: '章節必須是 1~8 或 一~八' };
  }

  const raw = readTextSafe(cardPath, '');
  const existingFps = new Set(raw.split(/\r?\n/).map(lineFingerprint).filter(Boolean));
  const kept = [];
  let skipped = 0;
  for (const line of String(content || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || /^##\s+/.test(t)) continue;
    const fp = lineFingerprint(line);
    if (fp && existingFps.has(fp)) {
      skipped++;
      continue;
    }
    if (fp) existingFps.add(fp);
    kept.push(line);
  }

  if (!kept.length) {
    return { ok: true, added: 0, skipped, message: '條目皆已存在或為空，已跳過重複。' };
  }

  const prefix = `## ${CHAPTER_NUMERALS[chapter - 1]}｜`;
  const lines = raw ? raw.split(/\r?\n/) : [];
  const start = lines.findIndex((l) => l.startsWith(prefix));

  backupXingxiFile(cardPath);

  if (start < 0) {
    let insertBefore = -1;
    for (let i = 0; i < lines.length; i++) {
      const m = /^##\s*([一二三四五六七八])\s*[、.．｜|·:：\-—]/.exec(String(lines[i] || ''));
      if (!m) continue;
      const idx = CHAPTER_NUMERALS.indexOf(m[1]) + 1;
      if (idx > chapter) {
        insertBefore = i;
        break;
      }
    }
    if (insertBefore >= 0) {
      const ordered = [...lines.slice(0, insertBefore), `${prefix}${CHAPTER_NAMES[chapter - 1]}`, ...kept, '', ...lines.slice(insertBefore)];
      writeTextAtomic(cardPath, ordered.join('\n').trimEnd() + '\n');
      return { ok: true, added: kept.length, skipped, chapter };
    }
    lines.push('', `${prefix}${CHAPTER_NAMES[chapter - 1]}`, ...kept);
    writeTextAtomic(cardPath, lines.join('\n').trim() + '\n');
    return { ok: true, added: kept.length, skipped, chapter };
  }

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  let insertAt = end;
  while (insertAt > start + 1 && !String(lines[insertAt - 1] || '').trim()) insertAt--;
  const merged = [...lines.slice(0, insertAt), ...kept, ...lines.slice(insertAt)];
  writeTextAtomic(cardPath, merged.join('\n').trimEnd() + '\n');
  return { ok: true, added: kept.length, skipped, chapter };
}

/**
 * Safe whole-chapter replacement for Chapter 2 (`二｜我是怎麼說話的`):
 * enforces quote cap (<=10) and rejects replacement if item count shrinks < 70%
 * when the chapter previously had >= 5 items (`dsh-xingxi` v0.3.0 data-loss guard).
 */
export function replaceChapterTwo(newContent, root, quoteLimit = 10) {
  const { cardPath } = ensureXingxiArchive(root);
  const raw = readTextSafe(cardPath, '');
  const lines = raw.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('## 二｜'));
  if (start < 0) return appendToChapter(2, newContent, root);

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }

  const incoming = String(newContent || '')
    .split(/\r?\n/)
    .filter((l) => !/^##\s*[一二三四五六七八]/.test(l.trim()));

  let quoteCount = 0;
  let trimmedQuotes = 0;
  const filtered = [];
  for (const line of incoming) {
    const isExample = /^\s*(\d+[.．]|[-*])\s/.test(line) && /[「『"“]/.test(line);
    if (isExample) {
      quoteCount++;
      if (quoteCount > quoteLimit) {
        trimmedQuotes++;
        continue;
      }
    }
    filtered.push(line);
  }
  if (!filtered.some((x) => x.trim())) {
    return { ok: false, error: '新內容為空，拒絕覆寫第二章。' };
  }

  const countItems = (arr) => arr.filter((l) => /^\s*(?:\d+[.、)]|[-*·]|[①②③④⑤⑥⑦⑧⑨⑩])/.test(l)).length;
  const oldCount = countItems(lines.slice(start + 1, end));
  const newCount = countItems(filtered);
  if (oldCount >= 5 && newCount < oldCount * 0.7) {
    return {
      ok: false,
      error: `安全攔截：原第二章有 ${oldCount} 條，這次只給了 ${newCount} 條（少於 70%），為防遺失資料已拒絕整章覆寫。`,
    };
  }

  backupXingxiFile(cardPath);

  const out = [...lines.slice(0, start), lines[start], ...filtered, '', ...lines.slice(end)];
  writeTextAtomic(cardPath, out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n');
  return { ok: true, trimmedQuotes };
}

function stripLeadingDiaryHeading(body, day) {
  const safeDay = String(day || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^\\s*#\\s*${safeDay}(?:\\s*日記|\\s*日记)?[^\\n]*(?:\\r?\\n)+`, 'i');
  let out = String(body || '').trim();
  while (re.test(out)) {
    out = out.replace(re, '').trim();
  }
  return out;
}

function previousLocalDay(nowMs) {
  const yesterday = new Date(nowMs);
  yesterday.setDate(yesterday.getDate() - 1);
  return localDayKey(yesterday.getTime());
}

function readLedger(path) {
  const ledger = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  for (const item of [ledger, ledger?.pickups ?? {}, ledger?.watermarks ?? {}]) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('拾星帳本格式錯誤');
  }
  for (const batch of Object.values(ledger.pickups || {})) {
    if (!batch?.id || !['sending', 'waiting', 'confirmed', 'failed'].includes(batch.status)
        || !Number.isFinite(batch.at) || !Number.isFinite(batch.cutoff)) throw Error('拾星批次格式錯誤');
  }
  return ledger;
}

function updateLedger(path, change) {
  return withFileLockSync(path, () => {
    const ledger = readLedger(path);
    const result = change(ledger);
    if (result?.ok) {
      ledger.updatedAt = new Date().toISOString();
      writeTextAtomic(path, JSON.stringify(ledger, null, 2) + '\n', { allowDirectWrite: false });
    }
    return result;
  });
}

function advanceDay(ledger, ts) {
  if (!(ts > 0)) return;
  const old = Number(ledger.水位Ms || 0);
  ledger.watermarks ??= {};
  if (old > 0) ledger.watermarks[localDayKey(old)] ??= old;
  const day = localDayKey(ts);
  ledger.watermarks[day] = Math.max(ledger.watermarks[day] || 0, ts);
  ledger.水位Ms = Math.max(old, ts);
}

function confirmBatch(ledger, batch) {
  batch.status = 'confirmed';
  advanceDay(ledger, batch.cutoff);
}

export function writePickupCard(root, pickupId, write) {
  if (pickupId === undefined) return write();
  return updateLedger(ensureXingxiArchive(root).ledgerPath, ledger => {
    const batch = Object.values(ledger.pickups || {}).find(b => b.id === pickupId);
    if (!pickupId || batch?.mode !== 'card_only' || batch.status === 'confirmed') {
      return { ok: false, error: '拾星編號已失效或模式錯誤，未寫入。' };
    }
    const result = write();
    if (result.ok) confirmBatch(ledger, batch);
    return result;
  });
}

export function readExistingDiarySnippet(root, day, maxChars = 1500) {
  const { diaryDir } = ensureXingxiArchive(root);
  const cleanDay = /^\d{4}-\d{2}-\d{2}$/.test(String(day || '').trim()) ? String(day).trim() : localDayKey();
  const path = join(diaryDir, `${cleanDay}.md`);
  if (!existsSync(path)) return '';
  const body = stripLeadingDiaryHeading(readTextSafe(path, ''), cleanDay);
  if (!body) return '';
  if (maxChars <= 0 || body.length <= maxChars) return body;
  return `…${body.slice(-maxChars)}`;
}

/**
 * Appends a diary section to `日記/YYYY-MM-DD.md`, strips duplicate date headings,
 * enforces historical read-only lock (`allowHistorical: false` blocks overwriting
 * already-archived diaries older than yesterday), and advances `.xingxi.json` progress.
 */
export function appendDiary({ date = localDayKey(), entry = '', now = Date.now(), allowHistorical = false, pickupId } = {}, root) {
  const { diaryDir, ledgerPath } = ensureXingxiArchive(root);
  const nowMs = Number(now) || Date.now();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim()) ? String(date).trim() : localDayKey(nowMs);
  const body = stripLeadingDiaryHeading(entry, day);
  if (!body) return { ok: false, error: '日記內容不可為空' };

  return updateLedger(ledgerPath, ledger => {
    const batch = ledger.pickups?.[day];
    if (pickupId !== undefined && (!pickupId || batch?.id !== pickupId || batch.mode === 'card_only' || batch.status === 'confirmed')) {
      return { ok: false, error: '拾星編號已失效或日期不符，未寫入。' };
    }
    const path = join(diaryDir, `${day}.md`);
    const prev = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const prevClean = prev.trim();

    // Historical read-only lock: archived diaries older than yesterday cannot be rewritten by AI
    const yesterday = previousLocalDay(nowMs);
    if (!allowHistorical && day < yesterday && existsSync(path) && prevClean.length > 0) {
      return {
        ok: false,
        readOnly: true,
        date: day,
        error: '該日期日記已封存為唯讀，不可回頭修改歷史；若發現當時記錯，請改用 xingxi_diary 在今天的日記裡補寫勘誤說明。',
      };
    }

    const skippedDuplicate = prevClean.includes(body);
    if (!skippedDuplicate) {
      const header = prevClean ? '' : `# ${day} 日記\n\n`;
      const sep = prevClean && !prev.endsWith('\n\n') ? (prev.endsWith('\n') ? '\n' : '\n\n') : '';
      writeTextAtomic(path, `${prev}${sep}${header}${body}\n`, { allowDirectWrite: false });
    }
    if (!ledger.已整理到 || day > ledger.已整理到) ledger.已整理到 = day;
    if (pickupId) confirmBatch(ledger, batch);
    else if (!batch && !skippedDuplicate && day === localDayKey(nowMs)) advanceDay(ledger, nowMs);
    return { ok: true, path, date: day, skippedDuplicate };
  });
}

/**
 * dsh-xingxi v0.3.6 / v0.3.7: sync `.xingxi.json` `已整理到` with actual non-empty
 * diary files (`>= 40` non-markup characters) so progress never gets stuck behind existing diaries.
 */
export function syncLedgerWithRealDiaries(root) {
  const { diaryDir, diaryDirCompat, ledgerPath } = ensureXingxiArchive(root);
  const ledger = readJsonSafe(ledgerPath, { 已整理到: '' }) || { 已整理到: '' };
  let latestDiaryDate = String(ledger['已整理到'] || '');

  for (const dir of [diaryDir, diaryDirCompat]) {
    if (!existsSync(dir)) continue;
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!name.toLowerCase().endsWith('.md') || name.includes('.bak-')) continue;
      const d = detectDate(name);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      if (latestDiaryDate && d <= latestDiaryDate) continue;
      const body = readTextSafe(join(dir, name), '');
      const substantive = body
        .replace(/^#.*$/gm, '')
        .replace(/^>.*$/gm, '')
        .replace(/\s+/g, '');
      if (substantive.length >= 40) {
        latestDiaryDate = d;
      }
    }
  }

  if (latestDiaryDate && latestDiaryDate !== String(ledger['已整理到'] || '')) {
    return updateLedger(ledgerPath, current => {
      if (!current.已整理到 || latestDiaryDate > current.已整理到) current.已整理到 = latestDiaryDate;
      return { ok: true, current };
    }).current;
  }
  return ledger;
}

function appendMaterialBlock(rawFilePath, headerLine, bodyLines) {
  const body = bodyLines.join('\n').trim();
  if (!body) return false;
  const fullBlock = `${headerLine}\n${body}\n`;
  if (!existsSync(rawFilePath)) {
    writeTextAtomic(rawFilePath, fullBlock, { allowDirectWrite: false });
    return true;
  }
  const prev = readFileSync(rawFilePath, 'utf8');
  if (prev.includes(body)) return false;

  // dsh-xingxi v0.3.6: longest-common-prefix / line-level delta append so later turns on the
  // same day are appended cleanly even when earlier turns of the same day are already present
  const existingLines = new Set(
    prev
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('# ') && l !== '── 之後 ──'),
  );
  const deltaLines = [];
  let pendingSectionHeader = '';
  for (const line of bodyLines) {
    const t = String(line || '').trim();
    if (!t) continue;
    // 多行訊息整段比對，保留不同訊息裡相同的後續行。
    if (t.includes('\n') && prev.includes('\n' + t + '\n')) continue;
    if (/^【.+】$/.test(t)) {
      pendingSectionHeader = t;
      continue;
    }
    if (existingLines.has(t)) continue;
    if (pendingSectionHeader) {
      if (deltaLines.length) deltaLines.push('');
      deltaLines.push(pendingSectionHeader);
      pendingSectionHeader = '';
    }
    deltaLines.push(line);
  }
  if (!deltaLines.length) return false;
  writeTextAtomic(rawFilePath, `${prev.trimEnd()}\n\n── 之後 ──\n${deltaLines.join('\n')}\n`, { allowDirectWrite: false });
  return true;
}

function isInternalTurnText(text) {
  const raw = String(text || '').trim();
  const clean = stripAntigravityWrappers(raw);
  return isInternalPickupSkipText(raw, clean);
}

/**
 * Slices verified `gemini_cat` conversation transcripts + Memory + Mood highlights
 * for a given date (`YYYY-MM-DD`) into `data/xingxi/原始對話/YYYY-MM-DD.txt` (matches DSH 切料 & 水位Ms).
 *
 * Also inspects cross-session spread and Antigravity `CHECKPOINT` compaction records so
 * same-day, same-window, non-compacted pickups can skip redundantly pasting 5,000 duplicate chars.
 */
export function prepareXingxiPickupMaterial(
  root,
  { date = localDayKey(), now = Date.now(), minTs = 0, maxTs = 0, targetConvId = '' } = {},
) {
  const { rawDir, ledgerPath } = ensureXingxiArchive(root);
  mkdirSync(rawDir, { recursive: true });
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim()) ? String(date).trim() : localDayKey(now);
  const ledger = readLedger(ledgerPath);
  const hasExplicitMin = Number(minTs) > 0;
  const watermark = hasExplicitMin ? Number(minTs) : Number(ledger.watermarks?.[day] ?? ledger.水位Ms ?? 0);
  const watermarkDay = watermark > 0 ? localDayKey(watermark) : '';
  const cutoffTs = Number(maxTs) > 0 ? Number(maxTs) : Number(now) || 0;
  const targetKey = canonicalSessionKey(targetConvId);

  const sessionEntries = listSessionTranscripts(root);
  const collectedTurns = [];
  const seenTurnKeys = new Set();
  let maxSeenTs = 0;
  let targetTranscriptFound = false;
  let hasOtherSessions = false;
  const targetCheckpointTs = [];

  for (const { conversationId, transcriptPath: tPath } of sessionEntries) {
    if (!tPath || !existsSync(tPath)) continue;
    const raw = readTextSafe(tPath, '');
    if (!raw) continue;
    const isTargetSession = Boolean(targetKey && canonicalSessionKey(conversationId) === targetKey);
    if (isTargetSession) targetTranscriptFound = true;

    for (const row of raw.split(/\r?\n/)) {
      if (!row.trim()) continue;
      let step;
      try { step = JSON.parse(row); } catch { continue; }
      const type = step?.type;

      if (type === 'CHECKPOINT') {
        if (isTargetSession) {
          const cpTs = step.created_at ? Date.parse(step.created_at) : 0;
          if (Number.isFinite(cpTs) && cpTs > 0) targetCheckpointTs.push(cpTs);
        }
        continue;
      }

      const rawContent = typeof step.content === 'string' ? step.content.trim() : '';
      if (!rawContent) continue;

      let content = '';
      let speaker = '';
      if (type === 'USER_INPUT') {
        if (isInternalTurnText(rawContent)) continue;
        content = stripAntigravityWrappers(rawContent);
        speaker = '主人';
      } else if (type === 'SYSTEM_MESSAGE' && step.source !== 'SYSTEM_SDK') {
        const unwrapped = unwrapSidecarSystemEnvelope(rawContent);
        if (!unwrapped.startsWith(TELEGRAM_INCOMING_MARKER)) continue;
        content = extractTelegramCleanUserText(rawContent);
        speaker = '主人（Telegram）';
      } else if (type === 'PLANNER_RESPONSE') {
        content = rawContent;
        speaker = 'Gemini-chan';
      } else {
        continue;
      }

      if (!content || content.startsWith('<')) continue;

      const ts = step.created_at ? Date.parse(step.created_at) : 0;
      if (Number.isFinite(ts) && ts > 0) {
        if (localDayKey(ts) !== day) continue;
        // dsh-xingxi v0.3.1: lock cutoff timestamp at pickup start
        if (cutoffTs > 0 && ts > cutoffTs) continue;
        // Same-day watermark rule (`dsh-xingxi` v0.2.6): later days' watermarks never wipe out backfills of earlier days
        if (watermark > 0 && (hasExplicitMin || watermarkDay === day) && ts <= watermark) continue;
        if (ts > maxSeenTs) maxSeenTs = ts;
      }

      if (targetKey && !isTargetSession) {
        hasOtherSessions = true;
      }

      const clock = Number.isFinite(ts) && ts > 0 ? localClockDisplay(ts) : day;
      const dedupKey = `${speaker}|${clock}|${content.slice(0, 160)}`;
      if (seenTurnKeys.has(dedupKey)) continue;
      seenTurnKeys.add(dedupKey);
      collectedTurns.push({ ts: Number.isFinite(ts) ? ts : 0, clock, speaker, content: content.slice(0, 1200) });
    }
  }

  collectedTurns.sort((a, b) => a.ts - b.ts);
  const linesOut = collectedTurns.map((t) => `[${t.clock}] ${t.speaker}：${t.content}`);
  const turnCount = collectedTurns.length;
  const firstTurnTs = collectedTurns.find((t) => t.ts > 0)?.ts || 0;

  // Also include same-day Memory & Mood timeline highlights via read-only module contracts
  const highlightLines = [];
  const dayMems = listMemoriesCreatedOnDay(root, day, { limit: 12 });
  if (dayMems.length) {
    highlightLines.push('【今日新增的記憶要點】');
    for (const m of dayMems) {
      highlightLines.push(`- ${m.text}${m.factKey ? `（鍵：${m.factKey}）` : ''}`);
    }
  }

  const dayMoods = listDayMoodTimeline(root, day, { limit: 10 });
  if (dayMoods.length) {
    if (highlightLines.length) highlightLines.push('');
    highlightLines.push('【今日心情波動紀錄】');
    for (const e of dayMoods) {
      highlightLines.push(`- [${localClockDisplay(e.at)}] 心情=${e.mood}：${e.reason}`);
    }
  }

  if (highlightLines.length) {
    linesOut.push('', ...highlightLines);
  }

  const rawFilePath = join(rawDir, `${day}.txt`);
  let appended = false;
  if (linesOut.length) {
    appended = withFileLockSync(rawFilePath, () => appendMaterialBlock(rawFilePath, `# ${day} 對話原始料`, linesOut));
  }

  const fullText = linesOut.join('\n');
  const totalChars = fullText.length;
  const previewText = fullText.slice(0, 5000);
  const previewTruncated = totalChars > previewText.length;
  const highlightsText = highlightLines.join('\n').slice(0, 2000);
  const existingChars = existsSync(rawFilePath) ? readTextSafe(rawFilePath, '').length : 0;

  const isDifferentDay = day !== localDayKey(now);
  const hasCompaction = Boolean(firstTurnTs > 0 && targetCheckpointTs.some((cpTs) => cpTs > firstTurnTs));
  const previewReasons = [];
  if (isDifferentDay) previewReasons.push('跨日補跑');
  if (hasOtherSessions) previewReasons.push('今日曾跨多個對話視窗');
  if (hasCompaction) previewReasons.push('今日曾發生上下文壓縮');
  const canOmitRawPreview = Boolean(
    targetKey && targetTranscriptFound && !isDifferentDay && !hasOtherSessions && !hasCompaction,
  );

  return {
    ok: true,
    date: day,
    turnCount,
    totalChars,
    hasContent: linesOut.length > 0 || existingChars > 0,
    hasNewDelta: linesOut.length > 0,
    appended,
    maxSeenTs,
    filePath: rawFilePath,
    existingChars,
    previewText,
    previewTruncated,
    highlightsText,
    hasOtherSessions,
    hasCompaction,
    isDifferentDay,
    canOmitRawPreview,
    previewReasons,
  };
}

export function buildXingxiPickupPrompt(root, { date, scheduleMode = 'both', material } = {}) {
  const { cardPath, diaryDir, wikiDir } = ensureXingxiArchive(root);
  const day = date || localDayKey();
  const topicPages = listWikiPages(root).filter((p) => !p.isCatalog);
  const wikiSummary = topicPages.length
    ? `目前共 ${topicPages.length} 頁：${topicPages.slice(0, 12).map((p) => `[[${p.title}]]`).join('、')}${topicPages.length > 12 ? '…' : ''}`
    : '目前尚無主題頁，若今日或既有記憶已有重要人物、專案、偏好或常聊話題，可趁這次整理建出首批主題頁並同步寫入 `目錄`';

  const modeNote = scheduleMode === 'card_only'
    ? '本次模式為「只拾星更新記憶卡 ＋ 認識」：請整理長期價值條目呼叫 `xingxi_append` 寫入記憶卡，並視需要用 `xingxi_wiki_write` 維護主題認識頁與 `目錄`，這次不必生成日記。'
    : scheduleMode === 'diary_only'
      ? `本次模式為「只寫今日日記」：請替今天發生的事與心情脈絡呼叫 \`xingxi_diary\`（參數為 \`entry\` 與 \`date: "${day}"\`）寫進今日日記。`
      : `本次模式為「拾星（日記 ＋ 記憶卡 ＋ 認識）」：依序用 \`xingxi_diary\`（參數為 \`entry\` 與 \`date: "${day}"\`）寫今日日記、用 \`xingxi_append\` 維護記憶卡第 1~8 章、並用 \`xingxi_wiki_write\` 整理主題認識頁與 \`目錄\`。`;

  const parts = [
    XINGXI_PICKUP_MARKER,
    resolvePrompt('xingxi.pickupIntro', { date: day }, root),
    '',
    modeNote,
    `- 記憶卡位置：\`${cardPath}\`（先呼叫 \`xingxi\` 確認現有內容，避免重複）`,
    `- 日記資料夾：\`${diaryDir}\`（目標日期：\`${day}\`，\`entry\` 開頭不必自帶 \`# ${day} 日記\` 標題，系統會自動補上）`,
    `- 主題認識頁資料夾：\`${wikiDir}\`（${wikiSummary}）`,
  ];

  const existingDiary = scheduleMode === 'card_only' ? '' : readExistingDiarySnippet(root, day, 1500);
  if (existingDiary) {
    parts.push(
      '',
      `⚠️ 注意：今日 \`日記/${day}.md\` 已經寫好前半段內容（如下）。**請只接續補寫之後的新發展與情緒，絕對不要重寫前面已記錄過的時段**：`,
      '```text',
      existingDiary,
      '```',
    );
  }

  if (material?.hasContent) {
    const totalChars = Number(material.totalChars || material.previewText?.length || 0);
    if (material.canOmitRawPreview === true) {
      parts.push(
        `- 原始對話料已完整存檔於：\`${material.filePath}\`（本次新切片 ${material.turnCount} 段，共 ${totalChars} 字）`,
        '（今日對話全部在本視窗內且未發生上下文壓縮，**直接依本視窗記憶歸檔即可，無需重複讀檔**；僅在覺得記憶有缺口、時間線對不上或想核對精準原話時，再用 `read_file` 查閱上述原始對話檔。）',
      );
      if (material.highlightsText) {
        parts.push('', '以下是今日的記憶與心情波動摘要：', '```text', material.highlightsText, '```');
      }
    } else {
      const reasonTag = Array.isArray(material.previewReasons) && material.previewReasons.length
        ? `｜已附摘要原因：${material.previewReasons.join('、')}`
        : '';
      parts.push(`- 原始對話料已切好存於：\`${material.filePath}\`（本次新切片 ${material.turnCount} 段，共 ${totalChars} 字${reasonTag}）`);
      if (material.previewText) {
        parts.push('', '以下是為你準備好的今日素材摘要：', '```text', material.previewText, '```');
      }
      if (material.previewTruncated) {
        const remain = Math.max(0, totalChars - (material.previewText?.length || 0));
        parts.push(
          `⚠️ 注意：今日新素材共 ${totalChars} 字，上方僅顯示前 ${material.previewText.length} 字（尚餘 ${remain} 字未顯示）；請先用 \`read_file\` 補讀 \`${material.filePath}\` 後半段再寫日記與更新認識，避免漏掉中後段細節。`,
        );
      } else {
        parts.push('（若覺得摘要與記憶對不上或想確認更早片段，可隨時用 `read_file` 檢視上述原始對話檔。）');
      }
    }
  } else {
    parts.push('', '（目前找不到落盤的歷史紀錄檔案或今日尚無新對話紀錄；請回顧你在本對話看過的近期互動來整理，如果真的沒什麼新內容可寫，就不用硬湊，簡短說一聲即可。）');
  }

  const rulesKey = scheduleMode === 'diary_only'
    ? 'xingxi.pickupRulesDiaryOnly'
    : scheduleMode === 'card_only'
      ? 'xingxi.pickupRulesCardOnly'
      : 'xingxi.pickupRulesBoth';
  const rulesText = resolvePrompt(rulesKey, { date: day, wikiDir }, root);
  if (rulesText) {
    parts.push('', rulesText);
  }
  const gapReport = buildWikiGapReport(root);
  if (gapReport) {
    parts.push('', gapReport);
  }
  return parts.join('\n');
}

/**
 * Builds an on-demand distillation prompt to create/organize `認識/*.md` + `目錄.md`
 * from existing Memory Card, historical Diaries, and current Wiki pages.
 */
export function buildWikiBootstrapPrompt(root) {
  const { wikiDir } = ensureXingxiArchive(root);
  const files = listXingxiFiles(root);
  const diaryDates = files
    .filter((f) => /^(?:日記|日记)\//.test(f.name))
    .map((f) => detectDate(f.name))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const diarySummary = diaryDates.length
    ? `共 ${diaryDates.length} 天：${diaryDates[0]} ~ ${diaryDates[diaryDates.length - 1]}`
    : '尚無日記';
  const topicPages = listWikiPages(root).filter((p) => !p.isCatalog);
  const existingSummary = topicPages.length
    ? `目前已有 ${topicPages.length} 頁：${topicPages.slice(0, 12).map((p) => `[[${p.title}]]`).join('、')}${topicPages.length > 12 ? '…' : ''}`
    : '目前 0 頁，尚未建立任何主題頁';

  const body = resolvePrompt(
    'xingxi.wikiBootstrapPrompt',
    { wikiDir, existingSummary, diarySummary },
    root,
  );
  const parts = [XINGXI_PICKUP_MARKER, body];
  const gapReport = buildWikiGapReport(root);
  if (gapReport) parts.push('', gapReport);
  return parts.join('\n');
}

/**
 * Dispatches the one-click historical Wiki distillation prompt to the active verified conversation.
 */
export async function executeWikiBootstrap({ root, targetConvId = '', sender = null } = {}) {
  const promptText = buildWikiBootstrapPrompt(root);
  let sent = false;
  let sendError = '';
  if (typeof sender === 'function' && targetConvId) {
    try {
      await sender(targetConvId, promptText);
      sent = true;
    } catch (err) {
      sendError = err?.message || String(err);
    }
  } else {
    sendError = '目前沒有已連線的 gemini_cat 對話視窗可供派發，請先開啟或回到貓窩對話後再試。';
  }
  return {
    ok: sent,
    sent,
    error: sendError,
    promptPreview: promptText.slice(0, 240),
  };
}

/**
 * Triggers a Xingxi pickup + diary prompt (`trigger`: `'scheduled' | 'manual'`).
 */
export async function executeXingxiPickup({
  root,
  trigger = 'manual',
  scheduleMode,
  date,
  now = new Date(),
  targetConvId = '',
  sender = null,
  force = false,
  retryAt,
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('拾星日期格式錯誤');
  const todayStr = date || localDayKey(nowMs);
  const yesterdayStr = previousLocalDay(nowMs);
  const cfg = loadXingxiConfig(root);
  const effectiveMode = scheduleMode || cfg.scheduleMode || 'both';
  let targetDateStr = todayStr;
  let isCatchUp = false;

  if (trigger === 'scheduled') {
    if (!cfg.autoScheduleEnabled) {
      return { action: 'disabled', cfg };
    }
    const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
    const targetMinutes = cfg.scheduleHour * 60 + cfg.scheduleMinute;
    // dsh-xingxi v0.3.6 + v0.3.8: if a previously active schedule missed yesterday (`lastScheduledDate` non-empty and < yesterday),
    // catch up on yesterday immediately without waiting until tonight's scheduled time
    const missedYesterday = Boolean(!date && cfg.lastScheduledDate && cfg.lastScheduledDate < yesterdayStr);
    if (nowMinutes < targetMinutes) {
      if (!missedYesterday) {
        return { action: 'before_time', cfg };
      }
      targetDateStr = yesterdayStr;
      isCatchUp = true;
    } else if (cfg.lastScheduledDate === todayStr) {
      return { action: 'already_ran_today', cfg };
    }
  }

  const { ledgerPath } = ensureXingxiArchive(root);
  const previous = readLedger(ledgerPath).pickups?.[targetDateStr];
  if (retryAt !== undefined && (previous?.at !== retryAt || previous?.status === 'confirmed')) {
    return { action: 'changed', date: targetDateStr, cfg };
  }
  if (previous && previous.status !== 'confirmed') {
    if (trigger === 'scheduled') {
      saveXingxiConfig({ lastScheduledDate: targetDateStr, lastScheduledAt: nowMs }, root);
      return { action: 'empty_skipped', reason: 'pending', date: targetDateStr, cfg };
    }
    if (!force || (previous.status !== 'failed' && nowMs - previous.at < 600000)) {
      return { action: 'pending', date: targetDateStr, cfg };
    }
  }
  const material = prepareXingxiPickupMaterial(root, { date: targetDateStr, now: nowMs, targetConvId });
  const existingDiary = readExistingDiarySnippet(root, targetDateStr, 200);
  const nothingNewToArchive = !material.hasContent || (!material.hasNewDelta && Boolean(existingDiary))
    || (previous?.status === 'confirmed' && previous.mode === effectiveMode && !material.turnCount && !material.appended);
  if (trigger === 'scheduled' && !force && nothingNewToArchive) {
    cfg.lastScheduledDate = targetDateStr;
    cfg.lastScheduledAt = nowMs;
    appendXingxiLog(cfg, `${targetDateStr} ${isCatchUp ? '補跑檢查' : '到點檢查'}：尚無新增對話／記憶料，已略過不打擾`, nowMs);
    saveXingxiConfig(cfg, root);
    return { action: 'empty_skipped', date: targetDateStr, catchUp: isCatchUp, material, cfg };
  }

  if (!targetConvId || typeof sender !== 'function') {
    if (trigger === 'scheduled') {
      appendXingxiLog(cfg, `${targetDateStr} 到點想拾星，但目前無在線對話（素材已先切存 ${material.turnCount} 段）`, nowMs);
      saveXingxiConfig(cfg, root);
    }
    return { action: 'no_target', date: targetDateStr, catchUp: isCatchUp, material, cfg };
  }

  const pickupId = randomUUID();
  const tool = effectiveMode === 'card_only' ? '最後一次 xingxi_append 或 xingxi_wiki_write' : 'xingxi_diary';
  const prompt = buildXingxiPickupPrompt(root, { date: targetDateStr, scheduleMode: effectiveMode, material })
    + '\n本批請只在 ' + tool + ' 的工具參數加上 "pickupId":"' + pickupId + '"，用於確認寫入。不要寫入正文或另發訊息。';
  // 僅鎖住帳本更新。等待 AGY 時，MCP 可能已開始寫入。
  const reserved = updateLedger(ledgerPath, ledger => {
    ledger.pickups ??= {};
    const current = ledger.pickups[targetDateStr];
    if (current?.id !== previous?.id || current?.status !== previous?.status) return { ok: false };
    ledger.pickups[targetDateStr] = { id: pickupId, mode: effectiveMode, at: nowMs, cutoff: material.maxSeenTs, status: 'sending' };
    return { ok: true };
  });
  if (!reserved.ok) return { action: 'pending', date: targetDateStr, cfg };
  const settle = status => updateLedger(ledgerPath, ledger => {
    const batch = ledger.pickups?.[targetDateStr];
    if (batch?.id !== pickupId || batch.status !== 'sending') return { ok: false };
    batch.status = status;
    return { ok: true };
  });
  try {
    await sender(targetConvId, prompt);
  } catch (err) {
    settle('failed');
    throw err;
  }
  settle('waiting');

  const tag = trigger === 'scheduled'
    ? (isCatchUp ? '錯過定時補跑已派發' : '定時拾星已派發')
    : '手動拾星已派發';
  const freshCfg = loadXingxiConfig(root);
  if (trigger === 'scheduled' && (!freshCfg.lastScheduledDate || freshCfg.lastScheduledDate <= targetDateStr)) {
    freshCfg.lastScheduledDate = targetDateStr;
    freshCfg.lastScheduledAt = nowMs;
  }
  appendXingxiLog(freshCfg, `${tag}（${targetDateStr} · 模式 ${effectiveMode} · 素材 ${material.turnCount} 段 → 對話 ${targetConvId.slice(-6)}）`, nowMs);
  saveXingxiConfig(freshCfg, root);

  return { action: 'dispatched', pickupId, date: targetDateStr, catchUp: isCatchUp, mode: effectiveMode, material, prompt, cfg: freshCfg };
}

const DIARY_SPLIT_CHARS = '我他她的了是在有和跟與及或就都也還又被把將給對向往從到去來說想問聽看寫讀吃喝玩睡買等著過完好沒不很太真只才卻但而這那其個種些裡中內外上下前後早午晚一兩二三四五六七八九十百半多幾每再已正先並更於為以所當隻條封場杯碗件份句篇段本能會要得讓令使';
const DIARY_SPLIT_RE = new RegExp(`[${DIARY_SPLIT_CHARS}]+`, 'g');
const DIARY_STOP_WORDS = new Set([
  '今天', '明天', '昨天', '昨晚', '凌晨', '早上', '上午', '中午', '下午', '傍晚', '晚上', '半夜',
  '剛才', '後來', '結果', '已經', '因為', '雖然', '如果', '而且', '還是', '原本', '竟然', '順便',
  '還好', '差點', '總算', '稍微', '一直', '終於', '其實', '突然', '發現', '告訴', '約好', '提到',
  '聊到', '跑去', '回來', '睡前', '醒來', '出門', '睡著', '睡死', '小時', '分鐘', '時候', '事情',
  '自己', '什麼', '怎麼', '為什麼', '這樣', '那樣', '開始', '結束', '繼續', '準備', '決定', '覺得',
  '感覺', '開心', '高興', '舒服', '溫暖', '難過', '緊張', '日記', '更新', '根本', '比較', '容易',
  '特別', '幾乎', '真的', '以為', '讀完', '回寄', '陪著', '陪睡',
]);

function extractExplicitDiaryKeywords(rawText) {
  const out = [];
  const seen = new Set();
  for (const m of String(rawText || '').matchAll(/^(?:關鍵詞|关键词|標籤|标签)[:：]\s*(.+)$/gm)) {
    for (const part of m[1].split(/[、,，;；|]+/)) {
      const clean = part.replace(/^[#*`\s]+|[`*.\s]+$/g, '').trim();
      if (clean.length < 2 || clean.length > 20 || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
      if (out.length >= 6) return out;
    }
  }
  return out;
}

function extractDiaryKeywordCandidates(rawText) {
  const txt = String(rawText || '')
    .replace(/^#\s*\d{4}-\d{2}-\d{2}.*$/gm, '')
    .replace(/^(?:關鍵詞|关键词|標籤|标签)[:：].*$/gm, '')
    .replace(/`[^`]+`/g, ' ');
  const terms = new Map();
  const boost = (w, v) => terms.set(w, (terms.get(w) || 0) + v);

  for (const m of txt.matchAll(/《([^》\n]{2,14})》/g)) {
    const w = m[1].trim();
    if (!DIARY_STOP_WORDS.has(w)) boost(w, 5);
  }
  for (const m of txt.matchAll(/「([^」\[\]\n]{2,8})」/g)) {
    const w = m[1].trim();
    if (!DIARY_STOP_WORDS.has(w) && !/[哈嗯啊哼哇！!？?…~]/.test(w)) boost(w, 2.5);
  }
  const cleaned = txt.replace(/[《》「」`*_#>]/g, ' ');
  for (const m of cleaned.matchAll(/[A-Za-z][A-Za-z0-9-]{2,16}/g)) {
    const w = m[0];
    if (!/^(md|json|txt)$/i.test(w)) boost(w, 2.5);
  }
  for (const run of cleaned.match(/[\u4e00-\u9fa5]+/g) || []) {
    for (const chunk of run.split(DIARY_SPLIT_RE)) {
      if (chunk.length < 2 || DIARY_STOP_WORDS.has(chunk)) continue;
      if (chunk.length <= 5) {
        boost(chunk, 1.8);
      } else {
        for (const sub of [chunk.slice(0, 4), chunk.slice(-4)]) {
          if (sub.length >= 2 && !DIARY_STOP_WORDS.has(sub)) boost(sub, 1.1);
        }
      }
    }
  }
  return terms;
}

/**
 * Builds bounded per-day keyword index lines for diaries outside the full-text window,
 * preferring explicit `關鍵詞：` tags and falling back to cross-diary TF-IDF terms.
 */
function buildOlderDiaryIndexLines(allDiaries, olderDiaries, { maxIndexChars = 800, maxPerDay = 4 } = {}) {
  if (!olderDiaries.length || maxIndexChars <= 0) return { lines: [], indexedCount: 0 };

  const docs = allDiaries.map((d) => ({
    date: d.date,
    explicit: extractExplicitDiaryKeywords(d.text),
    cands: extractDiaryKeywordCandidates(d.text),
  }));
  const df = new Map();
  for (const doc of docs) {
    for (const w of doc.cands.keys()) df.set(w, (df.get(w) || 0) + 1);
  }
  const docByDate = new Map(docs.map((doc) => [doc.date, doc]));
  const N = Math.max(1, docs.length);
  const maxAllowedDf = Math.max(2, Math.floor(N * 0.45));

  const lines = [];
  let usedChars = 0;
  let indexedCount = 0;
  for (const d of olderDiaries) {
    const doc = docByDate.get(d.date);
    if (!doc) continue;
    let picked = doc.explicit;
    if (!picked.length) {
      const ranked = [...doc.cands.entries()]
        .filter(([w]) => (df.get(w) || 0) <= maxAllowedDf)
        .map(([w, wgt]) => [w, wgt * Math.log((N + 1) / ((df.get(w) || 0) + 0.5)) * (w.length >= 3 ? 1.25 : 1)])
        .sort((a, b) => b[1] - a[1]);
      picked = [];
      for (const [w] of ranked) {
        if (picked.some((p) => p.includes(w) || w.includes(p))) continue;
        picked.push(w);
        if (picked.length >= maxPerDay) break;
      }
      if (!picked.length) {
        picked = [...doc.cands.keys()].slice(0, maxPerDay);
      }
    }
    const line = `- ${d.date}：${picked.join('、') || '日常記事'}`;
    if (usedChars + line.length + 1 > maxIndexChars) break;
    lines.push(line);
    usedChars += line.length + 1;
    indexedCount++;
  }
  return { lines, indexedCount };
}

/**
 * Builds startup memory context for `SessionStart` so every new conversation inside
 * `gemini_cat` inherits Xingxi's Memory Card + recent N days of diaries + bounded keyword index.
 */
export function buildSessionStartupContext(
  root,
  {
    maxCardChars = 8000,
    maxWikiCatalogChars = 2000,
    maxDiaryDays = 3,
    maxDiaryChars = 4000,
    olderIndexDays = 27,
    maxOlderIndexChars = 1200,
    readOnly = false,
    portable = false,
  } = {},
) {
  const { cardPath, ledgerPath } = readOnly ? archiveFiles(root) : ensureXingxiArchive(root);
  const files = listXingxiFiles(root, { readOnly });
  const cardText = readTextSafe(cardPath, '');

  const populatedSections = [];
  if (cardText) {
    const lines = cardText.split(/\r?\n/);
    let curHeader = '';
    let curBody = [];
    const flushSec = () => {
      if (!curHeader) return;
      const meaningful = curBody.filter((l) => l.trim() && !/^\s*>\s*這一章講什麼/.test(l));
      if (meaningful.length) {
        populatedSections.push(`${curHeader}\n${meaningful.join('\n')}`);
      }
      curHeader = '';
      curBody = [];
    };
    for (const l of lines) {
      if (/^##\s+/.test(l)) {
        flushSec();
        curHeader = l.trim();
      } else if (curHeader) {
        curBody.push(l);
      }
    }
    flushSec();
  }

  const diaryFiles = files
    .filter((f) => /^(?:日記|日记)\//i.test(f.name) && detectDate(f.name))
    .map((f) => ({ name: f.name, date: detectDate(f.name), text: f.text.trim() }))
    .sort((a, b) => (a.date > b.date ? -1 : 1));

  // Core high-importance fish memories (importance >= 0.85, non-superseded)
  const coreAnchors = listCoreMemoryAnchors(root, { minImportance: 0.85, limit: 8 });

  const ledger = readJsonSafe(ledgerPath, { 已整理到: '' }) || { 已整理到: '' };
  const blocks = [];

  if (populatedSections.length) {
    const fullCard = populatedSections.join('\n\n');
    const isTruncated = maxCardChars > 0 && fullCard.length > maxCardChars;
    const shownCard = isTruncated ? fullCard.slice(0, maxCardChars) : fullCard;
    const notice = !isTruncated ? '' : portable ? '\n…（記憶卡節錄）'
      : `\n…（記憶卡總長 ${fullCard.length} 字，以上顯示前 ${maxCardChars} 字；需要全文請呼叫 \`xingxi\`，長篇人物／偏好／經歷建議拆入 \`認識/\` 主題頁並以 \`xingxi_wiki_write\` 維護）`;
    const joinedCard = shownCard + notice;
    blocks.push(`【星汐長期記憶卡（開新對話自動注入｜已整理到：${ledger['已整理到'] || '持續累積中'}）】\n${joinedCard}`);
  } else {
    if (!portable) blocks.push('【星汐長期記憶卡】記憶卡目前剛建檔還沒有寫入具體經歷；若這段對話裡有值得長留一週以上的約定、性格或里程碑，記得用 `xingxi_append` 寫入記憶卡，長篇主題可寫入 `xingxi_wiki_write`。');
  }

  const wikiCatalogHeader = resolvePrompt('xingxi.wikiCatalogHeader', { wikiDir: getWikiDir(root) }, root);
  const wikiCatalogBlock = renderWikiCatalogBlock(root, {
    maxChars: maxWikiCatalogChars,
    header: portable ? '【我寫過的認識】主題目錄' : wikiCatalogHeader,
    portable,
  });
  if (wikiCatalogBlock) {
    blocks.push(wikiCatalogBlock);
  }

  if (diaryFiles.length) {
    const recentParts = [];
    let charsLeft = maxDiaryChars;
    let shownCount = 0;
    for (const d of diaryFiles.slice(0, maxDiaryDays)) {
      if (charsLeft <= 80) break;
      const chunk = d.text.slice(0, charsLeft);
      recentParts.push(`### 日記 ${d.date}\n${chunk}${d.text.length > charsLeft ? '…' : ''}`);
      charsLeft -= chunk.length;
      shownCount++;
    }

    const olderPool = diaryFiles.slice(shownCount);
    const { lines: indexLines, indexedCount } = buildOlderDiaryIndexLines(
      diaryFiles,
      olderPool.slice(0, olderIndexDays),
      { maxIndexChars: maxOlderIndexChars },
    );
    const unindexed = olderPool.slice(indexedCount);
    const indexBlock = indexLines.length
      ? `\n\n更早日記關鍵字索引${portable ? '' : '（想看細節可呼叫 `xingxi_read` 查對應日期）'}：\n${indexLines.join('\n')}`
      : '';
    const tailNote = unindexed.length
      ? `\n（更早還有 ${unindexed.length} 天日記：${unindexed[unindexed.length - 1].date} ~ ${unindexed[0].date}${portable ? '' : '，需要細節可用 `xingxi_read` 查'}）`
      : '';
    blocks.push(`【星汐近期日記（最近 ${shownCount} 天）】\n${recentParts.join('\n\n')}${indexBlock}${tailNote}`);
  }

  if (coreAnchors.length) {
    blocks.push(`【常駐核心約定與重點（高重要度記憶）】\n${coreAnchors.map((m) => `- ${m.text}`).join('\n')}`);
  }

  return blocks.join('\n\n');
}

export function readXingxiArchiveFile(relName, root) {
  const clean = String(relName || '').trim();
  if (!clean || clean.includes('..') || clean.startsWith('/') || clean.startsWith('\\')) {
    return { ok: false, error: '檔案名稱不合法' };
  }
  const files = listXingxiFiles(root, { includeRaw: true });
  const hit = files.find((f) => f.name === clean);
  if (!hit) return { ok: false, error: `找不到檔案：${clean}` };
  return { ok: true, name: hit.name, text: hit.text };
}

export function getXingxiSnapshot(root) {
  const graph = buildStarGraph(root);
  let ledger;
  try { ledger = readLedger(archiveFiles(root).ledgerPath); }
  catch { ledger = null; }
  const earliest = previousLocalDay(Date.now());
  const pickups = Object.entries(ledger?.pickups || {}).sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 7).map(([date, batch]) => ({ date, mode: batch.mode, status: batch.status, at: batch.at, recent: date >= earliest }));
  const card = readMemoryCard(root);
  const cfg = loadXingxiConfig(root);
  const allFiles = listXingxiFiles(root, { includeRaw: true });
  const files = allFiles.map((f) => ({
    name: f.name,
    chars: f.text.length,
    preview: f.text.slice(0, 180),
  }));
  const diaries = allFiles
    .filter((f) => /^(?:日記|日记)\//i.test(f.name))
    .map((f) => ({
      name: f.name,
      chars: f.text.length,
      preview: f.text.slice(0, 180),
      text: f.text,
    }))
    .sort((a, b) => (a.name > b.name ? -1 : 1));
  const rawLogs = allFiles
    .filter((f) => /^(?:原始對話|原始对话)\//i.test(f.name))
    .map((f) => ({ name: f.name, chars: f.text.length }))
    .sort((a, b) => (a.name > b.name ? -1 : 1));
  const today = localDayKey();
  const { rawDir } = archiveFiles(root);
  const todayRawPath = join(rawDir, `${today}.txt`);
  const todayMaterialChars = existsSync(todayRawPath) ? readTextSafe(todayRawPath, '').length : 0;

  const allWikiPages = listWikiPages(root);
  const catalogPage = allWikiPages.find((p) => p.isCatalog);
  const wikiPages = allWikiPages
    .filter((p) => !p.isCatalog)
    .map((p) => {
      const rel = computePageRelations(p, allWikiPages);
      return {
        title: p.title,
        relPath: p.relPath,
        chars: p.chars,
        mtimeMs: p.mtimeMs,
        links: rel.links,
        linkedFrom: rel.linkedFrom,
        missing: rel.missing,
        text: p.content,
      };
    });
  const wikiGaps = analyzeWikiGaps(root);

  return {
    ...graph,
    cardText: card.text,
    wikiPages,
    wikiCatalogText: catalogPage?.content || '',
    wikiGaps,
    files,
    diaries: diaries.slice(0, 20),
    rawLogs: rawLogs.slice(0, 14),
    backups: listXingxiBackups(root).slice(0, 20),
    scheduleConfig: {
      ...cfg,
      pickups,
      ledgerError: !ledger,
      logs: (cfg.logs || []).slice().reverse(),
    },
    todayMaterialChars,
  };
}
