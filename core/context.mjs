/**
 * 只組裝新對話的第一輪。呼叫端負責授權、傳送、計次與消耗一次性事件。
 * portable 不假定新平台已安裝伴侶工具。agy 用於對照既有開局內容。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildInChatMemoryRule, loadMemoryContext, recallMemories } from './memory.mjs';
import { buildInChatMoodRule, buildSessionMoodAnchor, consumeMoodInjection, loadMoodConfig } from './mood.mjs';
import { consumePendingNestContext } from './nest.mjs';
import { resolvePersona } from './persona.mjs';
import { resolvePrompt } from './prompts.mjs';
import { buildInChatSpeakUpRule, buildStartupSpeakUpStateSummary } from './speak-up.mjs';
import { getDataPaths, getProjectRoot } from './storage.mjs';
import { buildSessionStartupContext } from './xingxi.mjs';
import { getWikiDir } from './xingxi-wiki.mjs';

// 歷史對話保留原角色，絕不拼進系統指令。只保留能整段容納的最近對話。
export function selectRecentDialogue(rows, { after, before, maxChars = 4000 }) {
  if (![after, before, maxChars].every(Number.isSafeInteger) || after < 0 || before < after || maxChars < 0) {
    throw new Error('invalid-history-range');
  }
  const eligible = rows.filter(r => {
    const at = Date.parse(r.timestamp);
    return at > after && at < before && ['user', 'assistant'].includes(r.role)
      && typeof r.content === 'string' && r.content.trim();
  });
  const history = [];
  let chars = 0;
  for (let i = eligible.length - 1; i >= 0; i--) {
    const { role, content } = eligible[i];
    if (chars + content.length > maxChars) break;
    history.push({ role, content });
    chars += content.length;
  }
  return { history: history.reverse(), omitted: eligible.length - history.length };
}

// 舊模組缺檔時會初始化。獨立讀取只接受已建立的資料，不從空目錄猜測人設。
function checkStore(root) {
  const { dataDir } = getDataPaths(root);
  for (const name of ['persona/personas.json', 'fish-memory/store.json', 'mood/config.json',
    'speak-up/config.json', 'nest/state.json', 'xingxi/.xingxi.json']) {
    const value = JSON.parse(readFileSync(join(dataDir, name), 'utf8').replace(/^\uFEFF/, ''));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-context-source');
  }
  readFileSync(join(dataDir, 'xingxi', '記憶卡.md'), 'utf8');
  if (loadMemoryContext(root).storageError) throw new Error('invalid-memory');
}

export function buildCompanionContext({
  root = getProjectRoot(), sessionId = '', input = '', now = Date.now(),
  format = 'portable', previous = null,
} = {}) {
  if (!['portable', 'agy'].includes(format) || !Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime())) {
    throw new Error('invalid-context-options');
  }
  checkStore(root);
  const portable = format === 'portable';
  const sections = [];
  const add = (key, text) => { if (text) sections.push({ key, text }); };
  const persona = resolvePersona({ root, sessionId });
  const mood = loadMoodConfig(root);
  const nest = consumePendingNestContext(root, { now, consume: false, persist: false });

  add('xingxi', buildSessionStartupContext(root, { portable, readOnly: true }));
  if (input) add('recall', recallMemories(input, { root, now, recordSample: false, saveTrace: false }).rendered);
  if (!portable) {
    add('moodRule', buildInChatMoodRule(mood));
    add('memoryRule', buildInChatMemoryRule(root, { now, ownerName: mood.ownerName, selfName: mood.selfName }));
    add('wikiRule', resolvePrompt('xingxi.wikiRule', { wikiDir: getWikiDir(root) }, root));
    add('speakUpRule', buildInChatSpeakUpRule(root));
  }
  add('plans', buildStartupSpeakUpStateSummary(root, now, { portable }));
  add('nest', resolvePrompt('nest.startupStatusLine', {
    bondLevel: nest.bondLevel, bond: nest.bond, todayCareCount: nest.todayCareCount,
    sleepTag: nest.sleeping ? '｜打盹中' : '',
    pendingTag: nest.pendingCount ? '｜待帶入互動 ' + nest.pendingCount + ' 項' : '',
  }, root));
  add('moodEvent', consumeMoodInjection({ root, consume: false, now }).inject);
  add('interaction', nest.text);
  add('persona', persona.effectiveText || (portable ? '' : resolvePrompt('startup.noPersonaFallback', null, root)));
  add('mood', buildSessionMoodAnchor(root, now));
  const dialogue = previous
    ? selectRecentDialogue(previous.rows, { after: previous.after, before: now, maxChars: previous.maxChars })
    : { history: [], omitted: 0 };
  return {
    version: 1, format, sections, system: sections.map(s => s.text).join('\n\n'),
    ...dialogue, personaSource: persona.source,
  };
}
