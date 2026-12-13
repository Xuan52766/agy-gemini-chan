import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  getMemorySnapshot, loadMemoryStore, mutateMemory, recallMemories, rememberMemory, saveMemoryStore,
} from '../core/memory.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'gcat-memory-'));
  const before = process.env.GEMINI_CAT_DATA_DIR;
  const dir = join(root, 'data');
  process.env.GEMINI_CAT_DATA_DIR = dir;
  mkdirSync(join(dir, 'fish-memory'), { recursive: true });
  t.after(() => {
    if (before === undefined) delete process.env.GEMINI_CAT_DATA_DIR;
    else process.env.GEMINI_CAT_DATA_DIR = before;
    rmSync(root, { recursive: true, force: true });
  });
  return { root, path: join(dir, 'fish-memory', 'store.json') };
}

test('損壞、截斷和未知版本不當成新存檔，讀寫都不能覆蓋原檔', t => {
  const { root, path } = fixture(t);
  for (const text of ['', '{"memories":[', 'null', '{}', '[]', '{"memories":[null]}',
    '{"version":2,"memories":[]}', '{"memories":{}}']) {
    writeFileSync(path, text, 'utf8');
    const snapshot = getMemorySnapshot(root);
    assert.match(snapshot.storageError, /原檔已保留/);
    assert.equal(snapshot.policy.enabled, false);
    for (const fn of [
      () => loadMemoryStore(root),
      () => rememberMemory({ text: '新記憶' }, { root }),
      () => recallMemories('測試', { root, saveTrace: true }),
      () => mutateMemory('resetPolicy', {}, root),
      () => saveMemoryStore({ memories: [] }, root),
    ]) {
      assert.throws(fn, { code: 'MEMORY_STORE_INVALID' });
      assert.equal(readFileSync(path, 'utf8'), text);
    }
  }
});

test('無法讀取檔案時回報 I/O 錯誤，不會重新初始化', t => {
  const { root, path } = fixture(t);
  mkdirSync(path);
  assert.throws(() => loadMemoryStore(root), { code: 'EISDIR' });
});

test('拒絕以舊快照覆寫新記憶，重新讀取後仍可儲存', t => {
  const { root } = fixture(t);
  const stale = loadMemoryStore(root);
  assert.ok(rememberMemory({ text: '晚上去看星星' }, { root }).ok);
  assert.throws(() => saveMemoryStore(stale, root), { code: 'MEMORY_STORE_CONFLICT' });
  const fresh = loadMemoryStore(root);
  assert.equal(fresh.memories.length, 1);
  fresh.turnSeq++;
  saveMemoryStore(fresh, root);
  assert.equal(loadMemoryStore(root).turnSeq, 1);
});

test('多行程同時強化、記錄對話和修改設定，不遺失更新', async t => {
  const { root } = fixture(t);
  const { memory } = rememberMemory({ text: '測試用的藍莓派約定' }, { root });
  const worker = new URL('../core/memory.mjs', import.meta.url).href;
  const runs = 12;
  const jobs = [
    'mutateMemory("reinforce", { id })',
    'mutateMemory("reinforce", { id })',
    'recallMemories("藍莓派", { recordSample: true, saveTrace: true })',
    'mutateMemory("updatePolicy", {policy:{ownerPronoun:"他"}})',
  ];
  const results = await Promise.all(jobs.map(job => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e',
      'import {mutateMemory,recallMemories} from ' + JSON.stringify(worker) + ';' +
      'const id=' + JSON.stringify(memory.id) + ';for(let i=0;i<' + runs + ';i++){' +
      'const res=' + job + ';if(res.ok===false)throw Error("operation failed");}',
    ], { windowsHide: true, stdio: 'inherit', env: { ...process.env, GEMINI_CAT_ROOT: root } });
    child.once('error', reject);
    child.once('exit', resolve);
  })));
  assert.deepEqual(results, [0, 0, 0, 0]);
  const store = loadMemoryStore(root);
  assert.equal(store.turnSeq, runs);
  assert.equal(store.traces.length, runs);
  assert.equal(store.policy.ownerPronoun, '他');
  assert.equal(store.memories[0].reinforceCount, runs * 2);
});
