import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDataPaths } from '../core/storage.mjs';
import { executeXingxiPickup, appendDiary, prepareXingxiPickupMaterial, saveXingxiConfig, getXingxiSnapshot, searchXingxiArchive } from '../core/xingxi.mjs';

const date = '2026-12-10';
const now = Date.parse(date + 'T23:31:00');
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pickup-'));
  const prev = process.env.GEMINI_CAT_DATA_DIR;
  process.env.GEMINI_CAT_DATA_DIR = join(root, 'data');
  t.after(() => {
    if (prev === undefined) delete process.env.GEMINI_CAT_DATA_DIR;
    else process.env.GEMINI_CAT_DATA_DIR = prev;
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { runtimeDir } = getDataPaths(root);
  mkdirSync(runtimeDir, { recursive: true });
  const transcriptPath = join(runtimeDir, 'one.jsonl');
  writeFileSync(join(runtimeDir, 'sessions.json'), JSON.stringify({ sessions: [{ conversationId: 'one', transcriptPath }] }), 'utf8');
  writeFileSync(transcriptPath, ['23:29','23:32'].map((time,i) => JSON.stringify({
    type: 'USER_INPUT', created_at: date + 'T' + time + ':00', content: i ? '稍後的訊息' : '第一段\n第二段',
  })).join('\n'), 'utf8');
  saveXingxiConfig({ autoScheduleEnabled: true, scheduleHour: 23, scheduleMinute: 30, scheduleMode: 'both' }, root);
  const run = (options = {}) => executeXingxiPickup({ root, targetConvId:'one', now, sender:async () => {}, trigger:'scheduled', ...options });
  const read = () => prepareXingxiPickupMaterial(root, { date, now: now + 600000 });
  return { root, run, read };
}

test('按日期查日記不混入原始對話或其他年份', t => {
  const { root, read } = fixture(t);
  read();
  appendDiary({date, entry:'當日日記', now}, root);
  appendDiary({date:'2025-12-10', entry:'去年的記錄', now}, root);
  const diary = searchXingxiArchive({date,kind:'diary'}, root);
  assert.match(diary.text,/當日日記/);
  assert.doesNotMatch(diary.text,/原始對話|去年的記錄/);
  const raw = searchXingxiArchive({date,kind:'raw'}, root);
  assert.match(raw.text,/第一段/);
  assert.doesNotMatch(raw.text,/當日日記/);
  assert.equal(searchXingxiArchive({date:'2024-12-10',kind:'diary'},root).ok,false);
  assert.equal(searchXingxiArchive({file:'原始對話',kind:'diary'},root).ok,false);
});

test('派發和一般寫入不會消耗待整理素材，跨日確認只涵蓋切片範圍', async t => {
  const { root, run, read } = fixture(t);
  const batch = await run();
  assert.equal(read().turnCount, 2);
  assert.ok(batch.pickupId && batch.prompt.includes(batch.pickupId));
  assert.equal(appendDiary({ date, now, entry:'手動補記' }, root).ok, true);
  assert.equal(read().turnCount, 2);
  const args = { date, now: now + 3600000, entry:'已整理', pickupId:batch.pickupId };
  assert.equal(appendDiary({ ...args, date:'2026-12-11' },root).ok,false);
  appendDiary({ date:'2026-12-11', now:args.now, entry:'翌日' },root);
  assert.equal(appendDiary(args,root).ok,true);
  assert.equal(read().turnCount, 1);
  assert.match(read().previewText,/稍後的訊息/);
  assert.equal(readFileSync(read().filePath,'utf8').split('第一段').length,2);
  assert.equal(getXingxiSnapshot(root).scheduleConfig.pickups[0].status,'confirmed');
});

test('派發中防止重複，逾時只允許手動重試，拒絕舊回覆', async t => {
  const { root, run, read } = fixture(t);
  let release;
  const sending = run({sender:() => new Promise(resolve => { release = resolve; })});
  let sends = 0;
  await run({sender:async () => { sends++; }});
  release();
  const old = await sending;
  assert.equal(sends,0);
  assert.equal((await run({ trigger:'manual',force:true })).action,'pending');
  const retry = await run({ trigger:'manual',force:true,now:now+700000 });
  assert.equal(retry.action,'dispatched');
  assert.equal(appendDiary({date,now,entry:'過時',pickupId:old.pickupId},root).ok,false);
  assert.equal(read().turnCount,2);
  assert.equal(appendDiary({date,now,entry:'正確',pickupId:retry.pickupId},root).ok,true);
  assert.equal(read().turnCount,0);
});

test('派發例外保留素材，定時不重送，手動可補救', async t => {
  const {run, read} = fixture(t);
  await assert.rejects(run({sender:async () => { throw Error('offline'); }}), /offline/);
  assert.equal(read().turnCount,2);
  assert.notEqual((await run()).action,'dispatched');
  assert.equal((await run({trigger:'manual',force:true})).action,'dispatched');
});

function mcp(name, args) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../mcp/server.mjs',import.meta.url))], {
    encoding:'utf8', timeout:5000,
    input:JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/call', params:{ name, arguments:args }})+'\n',
  });
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout).result.content[0].text;
}

test('MCP 讀取切片不確認進度，僅記憶卡模式須寫入成功', async t => {
  const {run,read} = fixture(t);
  assert.match(mcp('xingxi_pickup',{date}),/拾星原料/);
  assert.equal(read().turnCount,2);
  const {pickupId} = await run({scheduleMode:'card_only'});
  assert.match(mcp('xingxi_append',{pickupId,chapter:'9',content:'- 測試'}),/✗/);
  assert.equal(read().turnCount,2);
  assert.match(mcp('xingxi_append',{pickupId,chapter:'3',content:'- 測試'}),/已更新/);
  assert.equal(read().turnCount,1);
});

test('MCP 比派發返回更早寫入，狀態仍維持已確認', async t => {
  const {root,run,read} = fixture(t);
  await run({sender:async (_,prompt) => {
    const pickupId = prompt.match(/"pickupId":"([^"]+)"/)[1];
    assert.match(mcp('xingxi_diary',{date,entry:'測試日記',pickupId}),/已寫入/);
  }});
  assert.equal(read().turnCount,1);
  assert.equal(getXingxiSnapshot(root).scheduleConfig.pickups[0].status,'confirmed');
  assert.equal((await run({trigger:'manual',force:true,retryAt:now})).action,'changed');
});

test('損毀的帳本不能被重建或觸發派發', async t => {
  const { root, run, read } = fixture(t);
  read();
  const path = join(getDataPaths(root).xingxiDir, '.xingxi.json');
  writeFileSync(path, '{"pickups":', 'utf8');
  let sent = false;
  await assert.rejects(run({sender:async () => { sent = true; }}), SyntaxError);
  assert.equal(sent, false);
  assert.equal(getXingxiSnapshot(root).scheduleConfig.ledgerError, true);
  assert.equal(readFileSync(path,'utf8'), '{"pickups":');
});
