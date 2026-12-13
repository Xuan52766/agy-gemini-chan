import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { observeAgyExit } from '../sidecar/lifecycle.mjs';


const moduleUrl = new URL('../core/telegram.mjs', import.meta.url).href;
const worker = [
  'const tg = await import(process.env.TG_MODULE);',
  'const root = process.env.TG_TEST_DIR;',
  'const fetchFn = async () => {',
  '  process.send("request");',
  '  await new Promise(resolve => process.once("message", resolve));',
  '  return {text:async()=>JSON.stringify({ok:true,result:[]})};',
  '};',
  'await tg[process.env.TG_METHOD](root,{fetchFn});',
  'process.send("done");',
].join('\n');

for (const method of ['flushTelegramOutbox', 'pollTelegramOnce']) {
  test(method + ' 跨程序同時執行只准一個發出請求', {timeout:15000}, async t => {
    const root = mkdtempSync(join(tmpdir(), 'tg-workers-'));
    const data = join(root, 'data');
    const dir = join(data, 'telegram');
    const children = [];
    t.after(async () => {
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
          const ended = once(child, 'exit');
          child.kill();
          await ended;
        }
      }
      rmSync(root, { recursive: true, force: true });
    });
    mkdirSync(join(dir,'outbox'), {recursive:true});
    writeFileSync(join(dir,'config.json'), JSON.stringify({enabled:true,botToken:'123456:TEST_ONLY_NOT_REAL',receiveEnabled:true}), 'utf8');
    writeFileSync(join(dir,'outbox','job.json'), JSON.stringify({chatIds:['42'],text:'test'}), 'utf8');
    function start() {
      const child = spawn(process.execPath, ['--input-type=module','-e',worker], {
        stdio:['ignore','ignore','inherit','ipc'],
        env:{...process.env,GEMINI_CAT_DATA_DIR:data,TG_MODULE:moduleUrl,TG_TEST_DIR:root,TG_METHOD:method},
      });
      children.push(child);
      return child;
    }
    const crashed = start();
    assert.equal((await once(crashed,'message'))[0], 'request');
    const exited = once(crashed, 'exit');
    crashed.kill();
    await exited;
    const first = start();
    assert.equal((await once(first,'message'))[0],'request');
    const second = start();
    assert.equal((await once(second,'message'))[0],'done');
    const done = once(first,'message');
    first.send('release');
    assert.equal((await done)[0],'done');
    const third = start();
    assert.equal((await once(third,'message'))[0],method === 'pollTelegramOnce' ? 'request' : 'done');
  });
}

test('長輪詢交接保留 offset，不從舊側欄轉傳', async t => {
  const root = mkdtempSync(join(tmpdir(), 'tg-handoff-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const previous = process.env.GEMINI_CAT_DATA_DIR;
  process.env.GEMINI_CAT_DATA_DIR = join(root,'data');
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_CAT_DATA_DIR;
    else process.env.GEMINI_CAT_DATA_DIR = previous;
  });
  const dir = join(root,'data','telegram');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'config.json'),JSON.stringify({enabled:true,receiveEnabled:true,allowedChatId:'42',botToken:'123456:TEST_ONLY_NOT_REAL'}),'utf8');
  writeFileSync(join(dir,'state.json'),JSON.stringify({lastUpdateId:8}),'utf8');
  const { pollTelegramOnce } = await import(moduleUrl);
  const offsets = [];
  let dispatched = 0;
  const options = {
    fetchFn: async (_, req) => {
      offsets.push(JSON.parse(req.body).offset);
      return { text: async () => JSON.stringify({ok:true,result:[{
        update_id:9,message:{message_id:1,chat:{id:42,type:'private'},from:{id:42},text:'test'},
      }]}) };
    },
    dispatchToConversation: async () => { dispatched++; },
  };
  const old = await pollTelegramOnce(root,{ ...options, isOwner: () => false });
  assert.equal(old.skipped,true);
  assert.equal(dispatched,0);
  assert.equal(JSON.parse(readFileSync(join(dir,'state.json'),'utf8')).lastUpdateId,8);
  await pollTelegramOnce(root,options);
  assert.deepEqual(offsets,[9,9]);
  assert.equal(dispatched,1);
  assert.equal(JSON.parse(readFileSync(join(dir,'state.json'),'utf8')).lastUpdateId,9);
});

test('僅在已辨識的 AGY 主程序消失時停止，權限不足時保留側欄', () => {
  let exits = 0;
  let check;
  let code = 'EPERM';
  const options = {
    platform: 'win32',
    parent: 222,
    run: (_,args,opts,done) => {
      assert.equal(opts.windowsHide,true);
      assert.match(args.at(-1), /ProcessId=222/);
      done(null,'333\r\n');
    },
    probe: pid => {
      assert.equal(pid,333);
      if (code) throw Object.assign(Error(),{code});
    },
    every: cb => { check = cb; return { unref() {} }; },
  };
  observeAgyExit(() => exits++, {...options, run: (_,args,opts,done) => done(null,'')});
  assert.equal(check,undefined);
  observeAgyExit(() => exits++, options);
  check();
  code = '';
  check();
  assert.equal(exits,0);
  code = 'ESRCH';
  check();
  assert.equal(exits,1);
});
