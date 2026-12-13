import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, rmSync, cpSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mutatePersona, resolvePersona } from '../core/persona.mjs';
import { recallMemories, rememberMemory } from '../core/memory.mjs';
import { archiveDir, syncArchive, verifyArchive, auditArchive } from '../core/archive.mjs';
import { collectBackupEntries } from '../core/backup.mjs';
import { isAllowedTelegramSendPath } from '../core/telegram.mjs';
import { getSessionsFilePath } from '../core/sessions.mjs';
import { collectPortable, pack, verifyPortable } from '../scripts/portable.mjs';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'gcat-test-'));
  const prev = process.env.GEMINI_CAT_DATA_DIR;
  process.env.GEMINI_CAT_DATA_DIR = join(root, 'data');
  t.after(() => {
    if (prev === undefined) delete process.env.GEMINI_CAT_DATA_DIR;
    else process.env.GEMINI_CAT_DATA_DIR = prev;
    rmSync(root, { recursive: true, force: true });
  });
  const brain = join(root, '.gemini', 'antigravity', 'brain');
  const id = randomUUID();
  const logs = join(brain, id, '.system_generated', 'logs');
  const path = join(logs, 'transcript_full.jsonl');
  mkdirSync(logs, { recursive: true });
  mkdirSync(join(root, 'data', 'runtime'), { recursive: true });
  const sessions = [{ conversationId: id, transcriptPath: path, firstSeenAt: 1 }];
  const register = () => writeFileSync(getSessionsFilePath(root), JSON.stringify({ sessions }), 'utf8');
  register();
  const dir = archiveDir(root);
  const sync = args => syncArchive({ root, brain, ...args });
  const file = name => join(dir, id, name);
  return { root, id, logs, path, sessions, register, dir, sync, file, brain };
}
const event = (content, type = 'USER_INPUT', extra = {}) => JSON.stringify({
  created_at: '2026-12-10T05:06:07Z', type, content, ...extra,
}) + '\n';

test('獨立典藏超過 40 筆的早期對話、長文、Telegram、附件，離線可驗證且不外傳', t => {
  const { root, id, logs, path, sessions, register, dir, sync, file, brain } = setup(t);
  const image = join(logs, 'a #.jpg');
  writeFileSync(image, 'fake', 'utf8');
  const body = '貓'.repeat(1300) + '長文結尾';
  const raw = event('<USER_REQUEST>' + body + '</USER_REQUEST>', 'USER_INPUT',
    { media: [{ uri: pathToFileURL(image).href }] }) +
    event('private', 'SYSTEM_MESSAGE', { source: 'SYSTEM_SDK' }) +
    event('[TELEGRAM_INCOMING]\n訊息內容：\n早安', 'SYSTEM_MESSAGE') +
    event('晚安', 'PLANNER_RESPONSE', { thinking: 'private' });
  writeFileSync(path, raw, 'utf8');
  for (let i = 0; i < 41; i++) sessions.push({ conversationId: randomUUID(), firstSeenAt: 2 });
  register();
  assert.equal(sync(), null);
  const result = sync({ enableFrom: id });
  assert.equal(result.sessions, 1);
  assert.equal(result.issues.length, 41);
  assert.equal(sync().changed, 0);
  assert.equal(readFileSync(file('transcript_full.jsonl'), 'utf8'), raw);
  const text = readFileSync(file('messages.jsonl'), 'utf8');
  assert.ok(text.includes(body) && text.includes('早安') && !text.includes('private'));
  assert.equal(auditArchive(root).direct.over1200, 1);
  assert.ok(!collectBackupEntries(root).entries.some(e => e.name.startsWith('data/archive/')));
  assert.equal(isAllowedTelegramSendPath(file('chat.md'), root, {}).ok, false);
  renameSync(brain, brain + '-offline');
  assert.equal(verifyArchive(dir).checked, 4);
  assert.equal(sync({ only: id }).issues.includes('missing-source'), true);
  assert.equal(verifyArchive(dir).checked, 4);
  appendFileSync(file('chat.md'), 'damage', 'utf8');
  assert.throws(() => verifyArchive(dir), /checksum-mismatch/);
});

test('重跑、未寫完的尾行、來源縮短、重新產生及附件越界', t => {
  const { root, id, path, dir, sync, file } = setup(t);
  const one = event('first', 'USER_INPUT', { media: [{ uri: getSessionsFilePath(root) }] });
  writeFileSync(path, one, 'utf8');
  assert.equal(sync({ enableFrom: id }).unavailable, 1);
  const next = event('second', 'PLANNER_RESPONSE');
  appendFileSync(path, next.slice(0, 10), 'utf8');
  assert.equal(sync().issues.length, 1);
  assert.equal(readFileSync(file('transcript_full.jsonl'), 'utf8'), one);
  appendFileSync(path, next.slice(10), 'utf8');
  assert.equal(sync({ only: id }).changed, 1);
  assert.equal(readFileSync(file('messages.jsonl'), 'utf8').trim().split('\n').length, 2);
  writeFileSync(path, one, 'utf8');
  assert.deepEqual(sync().issues, ['shorter-source']);
  assert.equal(readFileSync(file('transcript_full.jsonl'), 'utf8'), one + next);
  writeFileSync(path, event('new') + next, 'utf8');
  assert.deepEqual(sync().issues, []);
  assert.equal(verifyArchive(dir).checked, 4);
});

test('真實 Stop 入口使用模擬宿主，離線搬移後能讀回人設、歷史、附件與新舊記憶', t => {
  const { root, id, logs, path, dir, sync, brain } = setup(t);
  const wav = join(logs, 'example.wav');
  writeFileSync(wav, 'synthetic', 'utf8');
  writeFileSync(path, event('藍莓甜點'), 'utf8');
  sync({ enableFrom: id });
  appendFileSync(path, event('[音檔](' + pathToFileURL(wav).href + ')', 'PLANNER_RESPONSE'), 'utf8');
  const run = workspace => spawnSync(process.execPath, [fileURLToPath(new URL('../hooks/stop.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 10000,
    env: { ...process.env, USERPROFILE: root, HOME: root, GEMINI_CAT_ROOT: root },
    input: JSON.stringify({ conversationId: id, transcriptPath: path, workspacePaths: [workspace] }),
  });
  assert.equal(run(root + '-other').status, 0);
  assert.equal(verifyArchive(dir).checked, 3);
  assert.equal(run(root).status, 0);
  assert.equal(verifyArchive(dir).checked, 4);
  assert.ok(mutatePersona('create', { name: '測試角色', text: '糖果店店長', activate: true }, root).ok);
  assert.ok(rememberMemory({ text: '藍莓檸檬塔的暗號是海鹽月光。' }, { root }).ok);
  const dest = join(root, 'offline');
  for (const sub of ['persona', 'archive', 'fish-memory']) {
    cpSync(join(root, 'data', sub), join(dest, 'data', sub), { recursive: true });
  }
  renameSync(brain, brain + '-offline');
  process.env.GEMINI_CAT_DATA_DIR = join(dest, 'data');
  assert.equal(verifyArchive(archiveDir(dest)).checked, 4);
  assert.match(readFileSync(join(archiveDir(dest), id, 'chat.md'), 'utf8'), /藍莓甜點/);
  assert.equal(resolvePersona({ root: dest }).effectiveText, '糖果店店長');
  assert.match(JSON.stringify(recallMemories('藍莓檸檬塔', { root: dest }).selected), /海鹽月光/);
  assert.ok(rememberMemory({ text: '抹茶冰淇淋的暗號是春天森林。' }, { root: dest }).ok);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 10000, env: { ...process.env, GEMINI_CAT_ROOT: dest },
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'recall', arguments: { query: '抹茶冰淇淋' } } }) + '\n',
  });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /春天森林/);
});

test('排除單一缺檔後不再重試，保留原登錄與其他異常', t => {
  const { id, sessions, register, sync, path, root, dir } = setup(t);
  sessions.push({ conversationId: randomUUID(), firstSeenAt: 2 });
  register();
  const original = readFileSync(getSessionsFilePath(root), 'utf8');
  assert.equal(sync({ enableFrom: id }).issues.length, 2);
  assert.deepEqual(sync({ excludeMissing: id }).issues, ['path-mismatch']);
  writeFileSync(path, event('不要收錄'), 'utf8');
  assert.equal(sync({ only: id, deep: true }).sessions, 0);
  assert.equal(sync({ deep: true }).sessions, 0);
  assert.equal(readFileSync(getSessionsFilePath(root), 'utf8'), original);
  assert.equal(JSON.parse(readFileSync(join(dir, 'enabled.json'), 'utf8')).excluded[0], id);
  assert.throws(() => sync({ excludeMissing: sessions[1].conversationId }), /not-missing/);
});

test('搬家包包含程式、立繪和對話，還原後停用外部派發且能偵測損壞', t => {
  const { root, id, path, sync } = setup(t);
  const put = (base, name, data) => {
    const file = join(base, name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, data, 'utf8');
  };
  writeFileSync(path, event('假對話'), 'utf8');
  sync({ enableFrom: id });
  const fixtures = {
    'package.json': '{}', 'scripts/portable.mjs': '// test', 'core/archive.mjs': '// test',
    'assets/geminichan/original/example.jpg': 'picture',
    'data/persona/personas.json': '{"disabledSessions":{"old":true}}',
    'data/fish-memory/store.json': '{"memories":[]}', 'data/xingxi/記憶卡.md': '假記憶卡',
    'data/speak-up/config.json': '{"enabled":true,"targetConversations":["old"]}',
    'data/xingxi/config.json': '{"autoScheduleEnabled":true}',
    'data/telegram/config.json': 'private', 'data/telegram/outbox/job.json': 'private',
    'data/persona/session-picks.json': 'private', 'data/archive/stray.txt': 'private',
    '.agents/skills/gemini-cat-backup/SKILL.md': 'private',
  };
  for (const [name, data] of Object.entries(fixtures)) put(root, name, data);
  assert.throws(() => pack(root, join(root, 'data')), /choose-external-folder/);
  const snapshot = collectPortable(root);
  const names = snapshot.map(item => item.name);
  assert.ok(!names.includes('data/runtime/sessions.json') && !names.includes('data/archive/enabled.json'));
  assert.ok(!snapshot.some(item => item.data.includes('private')));
  assert.ok(names.includes('assets/geminichan/original/example.jpg'));
  assert.equal(readFileSync(join(root, 'data/speak-up/config.json'), 'utf8'), fixtures['data/speak-up/config.json']);
  const dest = join(root, 'moved');
  for (const item of snapshot) put(dest, item.name, item.data);
  assert.equal(verifyPortable(dest).sessions, 1);
  const cfg = JSON.parse(readFileSync(join(dest, 'data/speak-up/config.json'), 'utf8'));
  assert.equal(cfg.enabled, false);
  assert.deepEqual(cfg.targetConversations, []);
  assert.equal(JSON.parse(readFileSync(join(dest, 'data/xingxi/config.json'), 'utf8')).autoScheduleEnabled, false);
  put(dest, 'data/xingxi/記憶卡.md', 'broken');
  assert.throws(() => verifyPortable(dest), /checksum-mismatch/);
});
