import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildCompanionContext, selectRecentDialogue } from '../core/context.mjs';
import { compareStartup, preview } from '../scripts/context.mjs';
import { buildSessionStartupContext } from '../core/xingxi.mjs';
import { loadMemoryStore } from '../core/memory.mjs';

const now = Date.parse('2026-12-13T23:42:02+08:00');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sid = 'synthetic-123456';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'gcat-context-'));
  const data = join(root, 'data');
  const old = process.env.GEMINI_CAT_DATA_DIR;
  process.env.GEMINI_CAT_DATA_DIR = data;
  t.after(() => {
    if (old === undefined) delete process.env.GEMINI_CAT_DATA_DIR;
    else process.env.GEMINI_CAT_DATA_DIR = old;
    rmSync(root, { recursive: true, force: true });
  });
  function write(rel, obj) {
    const path = join(data,rel);
    mkdirSync(dirname(path), {recursive:true});
    writeFileSync(path,typeof obj === 'string' ? obj : JSON.stringify(obj),'utf8');
  }
  write('persona/personas.json',{projectDefaultId:'sample',items:[{id:'sample', text:'合成的人設'}]});
  write('mood/config.json',{});
  write('speak-up/config.json',{ enabled:true,aiPlanEnabled:true });
  write('nest/state.json',{bond:55,pendingForChat:[{time:'08:00',chatLine:'保留待處理互動'}]});
  write('xingxi/.xingxi.json',{pickups:{day:{status:'confirmed',mode:'both',cutoff:now-2000}}});
  write('xingxi/記憶卡.md','## 一｜我是誰\n測試記憶卡');
  for (const d of [10,11,12,13]) write('xingxi/日記/2026-12-'+d+'.md','心情原文第'+d+'日');
  write('xingxi/認識/目錄.md','- [[植物]]');
  loadMemoryStore(root);
  const snapshot = () => readdirSync(data,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
    .map(e=>[e.name,digest(readFileSync(join(e.parentPath ?? e.path,e.name)))]).sort();
  return {root,data,write,snapshot};
}

test('離線組裝按原文保存最近三日日記、人設、心情與未消耗的互動，不寫入任何資料',t=>{
  const {root,snapshot,write} = fixture(t);
  write('speak-up/state.json',{silentUntil:now+60000});
  const before = snapshot();
  const opts = { root, now, input:'測試記憶卡' };
  const c = buildCompanionContext(opts);
  assert.deepEqual(buildCompanionContext(opts),c);
  assert.deepEqual(c.history,[]);
  assert.match(c.system,/合成的人設/);
  assert.match(c.system,/保留待處理互動/);
  assert.match(c.system,/自主勿擾/);
  assert.ok(c.system.includes('心情原文第13日') && c.system.includes('心情原文第11日'));
  assert.doesNotMatch(c.system,/心情原文第10日|xingxi_read|xingxi_open|speak_up_plan/);
  assert.ok(!c.system.includes(root));
  assert.equal(c.sections.at(-1).key,'mood');
  assert.deepEqual(snapshot(),before);
  write('nest/state.json',{sleeping:true,sleepStartedAt:now-86400000});
  const sleeping = snapshot();
  buildCompanionContext(opts);
  assert.deepEqual(snapshot(),sleeping);
  write('fish-memory/store.json','{');
  const broken = snapshot();
  assert.throws(()=>buildCompanionContext(opts));
  assert.deepEqual(snapshot(),broken);
});

test('同一份合成資料，獨立核心與正式 PreInvocation 首輪輸出一致', t => {
  const {root,data}=fixture(t);
  const input='晚安';
  const ctx=buildCompanionContext({root,input,format:'agy',sessionId:sid});
  const hook=spawnSync(process.execPath,[fileURLToPath(new URL('../hooks/pre-invocation.mjs',import.meta.url))],{
    input: JSON.stringify({workspacePaths:[root],cwd:root,conversationId:sid,lastUserInput:input,invocationNum:1}),
    encoding:'utf8',env:{...process.env,GEMINI_CAT_ROOT:root,GEMINI_CAT_DATA_DIR:data},
  });
  assert.equal(hook.status,0,hook.stderr);
  assert.equal(ctx.system,JSON.parse(hook.stdout).injectSteps[0].systemMessage.systemMessage);
});

test('以真實 Hook 開局格式對照，查出日記差異且拒絕損壞的對話',t=>{
  const {root,write} = fixture(t);
  const opts={root,now,format:'agy',sessionId:sid};
  const ctx=buildCompanionContext(opts);
  assert.equal(ctx.sections[0].text,buildSessionStartupContext(root));
  const time=new Date(now).toISOString();
  const file='transcript_full.jsonl';
  const raw=[
    {type:'USER_INPUT',content:'',created_at:time},
    {type:'SYSTEM_MESSAGE',source:'SYSTEM_SDK',content:'<SYSTEM_MESSAGE>\nThe following system message was injected by a PreInvocation hook:\n'+ctx.system+'\n</SYSTEM_MESSAGE>'},
  ].map(x=>JSON.stringify(x)).join('\n');
  write('archive/'+sid+'/'+file,raw);
  write('archive/manifest.json',{sessions:{[sid]:{files:{[file]:digest(raw)}}}});
  assert.equal(compareStartup(root,'123456').exact,true);
  write('xingxi/日記/2026-12-13.md','另一篇');
  const report=compareStartup(root,sid);
  assert.equal(report.normalizedMatch,false);
  assert.deepEqual(report.unmatchedSections,['xingxi']);
  assert.ok(!JSON.stringify(report).includes('合成的人設'));
  write('archive/'+sid+'/'+file,raw+' ');
  assert.throws(()=>compareStartup(root,sid),/archive-checksum/);
});

test('前一窗歷史嚴守時間、角色和篇幅，沒有確認進度時不猜測',t=>{
  const {root,write}=fixture(t);
  const rows=['user','tool','system','user','assistant','user'].map((role,i)=>({
    timestamp:new Date(now-2000+i*400).toISOString(),role,content:'片段'+i,
  }));
  const result=selectRecentDialogue(rows,{after:now-2000,before:now,maxChars:6});
  assert.deepEqual(result.history,[{role:'user',content:'片段3'},{role:'assistant',content:'片段4'}]);
  assert.equal(selectRecentDialogue(rows,{after:now-2000,before:now,maxChars:1}).omitted,2);
  const raw=rows.slice(0,-1).map(r=>JSON.stringify(r)).join('\n');
  write('archive/'+sid+'/messages.jsonl',raw);
  write('archive/manifest.json',{sessions:{[sid]:{files:{'messages.jsonl':digest(raw)}}}});
  const ctx=preview(root,sid);
  assert.deepEqual(ctx.history,result.history);
  assert.doesNotMatch(ctx.system,/片段3/);
  write('xingxi/.xingxi.json',{});
  assert.throws(()=>preview(root,sid),/no-confirmed-cutoff/);
});

test('命令列預設不印正文，只有 json 模式輸出可交給其他客戶端的內容',t=>{
  const {root,data,snapshot}=fixture(t);
  const before=snapshot();
  const run=args=>spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/context.mjs',import.meta.url)),...args],{
    encoding:'utf8',input:'',env:{...process.env,GEMINI_CAT_ROOT:root,GEMINI_CAT_DATA_DIR:data},
  });
  const result=run([]);
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stdout,/合成的人設|心情原文/);
  assert.match(JSON.parse(run(['json']).stdout).system,/合成的人設/);
  assert.deepEqual(snapshot(),before);
});
