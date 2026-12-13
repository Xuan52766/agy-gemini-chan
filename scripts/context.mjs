/** 本機新對話預覽與首輪比對。預設只輸出統計，不列出正文。 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCompanionContext } from '../core/context.mjs';
import { getDataPaths, getProjectRoot, stripAntigravityWrappers, unwrapSidecarSystemEnvelope } from '../core/storage.mjs';
import { getWikiDir } from '../core/xingxi-wiki.mjs';

function archived(root, selector, file) {
  const dir = join(getDataPaths(root).dataDir, 'archive');
  const { sessions } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  if (!/^[a-zA-Z0-9_-]{6,128}$/.test(selector || '')) throw Error('invalid-session');
  const matches = Object.keys(sessions).filter(id => /^[a-zA-Z0-9_-]+$/.test(id) && id.endsWith(selector));
  if (matches.length !== 1) throw Error('session-not-unique');
  const id = matches[0];
  const bytes = readFileSync(join(dir, id, file));
  if (createHash('sha256').update(bytes).digest('hex') !== sessions[id].files[file]) throw Error('archive-checksum');
  return { id, rows: bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) };
}

function summary(ctx) {
  return {
    format: ctx.format, personaSource: ctx.personaSource, chars: ctx.system.length,
    sections: Object.fromEntries(ctx.sections.map(s => [s.key, s.text.length])),
    history: ctx.history.length, omitted: ctx.omitted,
  };
}

// 僅容許認識目錄的 Windows 磁碟機大小寫差異，保留其他所有文字。
function normalizeDrive(text, root) {
  const dir = getWikiDir(root);
  if (!/^[A-Za-z]:\\/.test(dir)) return text;
  const lower = dir[0].toLowerCase() + dir.slice(1);
  return text.replaceAll(dir[0].toUpperCase() + dir.slice(1), lower);
}

export function compareStartup(root, selector) {
  const { id, rows } = archived(root, selector, 'transcript_full.jsonl');
  const pos = rows.findIndex(r => r.type === 'USER_INPUT');
  const message = rows[pos + 1];
  if (pos < 0 || rows.slice(0, pos).some(r => r.type === 'PLANNER_RESPONSE' || r.source === 'SYSTEM_SDK')
      || message?.type !== 'SYSTEM_MESSAGE' || message.source !== 'SYSTEM_SDK') throw Error('missing-startup');
  const now = Date.parse(rows[pos].created_at);
  const input = stripAntigravityWrappers(rows[pos].content);
  const ctx = buildCompanionContext({ root, sessionId: id, now, input, format: 'agy' });
  const reference = unwrapSidecarSystemEnvelope(message.content)
    .replace(/^The following system message was injected by a PreInvocation hook:\r?\n/, '');
  const expected = normalizeDrive(reference, root);
  const actual = normalizeDrive(ctx.system, root);
  const lines = expected.split('\n');
  const generated = actual.split('\n');
  return {
    ...summary(ctx), captured: message.content.length, reference: reference.length,
    exact: reference === ctx.system, normalizedMatch: expected === actual,
    changedLines: Array.from({ length: Math.max(lines.length, generated.length) }, (_, i) => i)
      .filter(i => lines[i] !== generated[i]).map(i => i + 1),
    unmatchedSections: ctx.sections.filter(s => !expected.includes(normalizeDrive(s.text, root))).map(s => s.key),
  };
}

export function preview(root, selector, input = '') {
  let previous = null;
  if (selector) {
    const { rows } = archived(root, selector, 'messages.jsonl');
    const ledger = JSON.parse(readFileSync(join(getDataPaths(root).xingxiDir, '.xingxi.json'), 'utf8'));
    const after = Math.max(0, ...Object.values(ledger.pickups || {})
      .filter(b => b.status === 'confirmed' && b.mode !== 'card_only').map(b => b.cutoff));
    if (!Number.isSafeInteger(after) || !after) throw Error('no-confirmed-cutoff');
    previous = { rows, after };
  }
  return buildCompanionContext({ root, previous, input });
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const [command = 'summary', selector, ...extra] = process.argv.slice(2);
    const root = getProjectRoot();
    if (extra.length || !['summary', 'compare', 'json'].includes(command)) throw Error('usage');
    if (command === 'compare') {
      const result = compareStartup(root, selector);
      console.log(JSON.stringify(result, null, 2));
      if (!result.normalizedMatch) process.exitCode = 2;
    } else {
      const ctx = preview(root, selector, command === 'json' && !process.stdin.isTTY ? readFileSync(0, 'utf8').trim() : '');
      const result = command === 'summary' ? summary(ctx)
        : { version: ctx.version, system: ctx.system, history: ctx.history, omitted: ctx.omitted };
      console.log(JSON.stringify(result, null, 2));
    }
  } catch (err) {
    const reason = /^[a-z-]+$/.test(err.message) ? err.message : (err.code || 'invalid-data');
    console.error('Context error:', reason, 'Usage: node scripts/context.mjs summary [previous] | compare <session> | json [previous]');
    process.exitCode = 1;
  }
}
