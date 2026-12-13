/**
 * @fileoverview Antigravity `PreInvocation` hook for `gemini_cat`.
 *
 * Per user turn (skipped cleanly on mid-turn tool re-invocations `invocationNum > 1`
 * so context is never duplicated):
 * 1. Updates live Cat Nest activity -> `'thinking'`
 * 2. Resolves strictly project-scoped Persona (`session > gemini_cat project`)
 * 3. Recalls matching Fish Memories & updates user speech ruler
 * 4. Consumes pending Mood injection (`event` / `label`) & supplies concise in-chat judge hint
 * 5. Drains pending Cat Nest interactions (`摸摸頭/餵小魚乾/小紙條`) so Sidecar care directly enters dialogue
 */

import { createHash } from 'node:crypto';
import { classifyInputSource, loadRegisteredSessions, registerProjectConversation } from '../core/bridge.mjs';
import { buildInChatMemoryRule, loadMemoryContext, recallMemories } from '../core/memory.mjs';
import { buildInChatMoodRule, buildSessionMoodAnchor, consumeMoodInjection, getMoodSnapshot, loadMoodConfig } from '../core/mood.mjs';
import { getNestSnapshot, consumePendingNestContext, loadNestState, setNestActivity, wakeFromSleep } from '../core/nest.mjs';
import { resolvePersona } from '../core/persona.mjs';
import { loadPromptOverrides, resolvePrompt } from '../core/prompts.mjs';
import {
  buildInChatSpeakUpRule,
  buildProactivePlanCue,
  buildStartupSpeakUpStateSummary,
  isKeepSleepingMessage,
  loadSpeakUpConfig,
  noteUserSpokeForSpeakUp,
} from '../core/speak-up.mjs';
import { extractTelegramCleanUserText } from '../core/telegram.mjs';
import {
  appendLogLine,
  canonicalSessionKey,
  getDataPaths,
  getProjectRoot,
  stripAntigravityWrappers,
} from '../core/storage.mjs';
import { buildSessionStartupContext, ensureXingxiArchive } from '../core/xingxi.mjs';
import { getWikiDir } from '../core/xingxi-wiki.mjs';
import {
  ensureInProjectScope,
  injectSystemContext,
  inspectTranscriptTail,
  readHookInput,
  writeHookOutput,
} from './lib.mjs';

const ROOT = getProjectRoot();
const LOG = `${getDataPaths(ROOT).runtimeDir}/hooks.log`;

function computePersonaHash(persona) {
  return createHash('sha1')
    .update(`${persona?.source || 'none'}:${persona?.persona?.id || ''}:${persona?.effectiveText || ''}`)
    .digest('hex')
    .slice(0, 16);
}

function computeRulesHash(moodCfg, memPolicy, spCfg, promptOverrides = {}) {
  return createHash('sha1')
    .update(JSON.stringify([
      'rules-v7',
      Boolean(moodCfg?.enabled),
      moodCfg?.judgeMode || 'hybrid',
      Boolean(moodCfg?.innerThoughtEnabled),
      moodCfg?.ownerName || '',
      moodCfg?.selfName || '',
      moodCfg?.selfPronoun || '',
      moodCfg?.inChatRulePrompt || '',
      Boolean(memPolicy?.enabled),
      memPolicy?.ownerPronoun || '',
      memPolicy?.selfPronoun || '',
      memPolicy?.inChatRulePrompt || '',
      Boolean(spCfg?.enabled),
      Boolean(spCfg?.aiPlanEnabled),
      spCfg?.scheduleTendency || 'high',
      Boolean(spCfg?.proactiveCueEnabled),
      spCfg?.respectActiveChatGapMin ?? 8,
      spCfg?.inChatRulePrompt || '',
      promptOverrides || {},
    ]))
    .digest('hex')
    .slice(0, 16);
}

function main() {
  const payload = readHookInput();
  if (!ensureInProjectScope(payload, ROOT)) {
    writeHookOutput({});
    return;
  }

  const sid = payload.conversationId || '';
  const sessions = loadRegisteredSessions(ROOT);
  const prevSess = sessions.sessions.find((s) => canonicalSessionKey(s.conversationId) === canonicalSessionKey(sid));

  const transcriptPath = payload.transcriptPath || prevSess?.transcriptPath || '';
  const transcriptInfo = inspectTranscriptTail(transcriptPath);
  const cleanPayloadInput = stripAntigravityWrappers(payload.lastUserInput);
  const invocationNum = Number(payload.invocationNum || 1);
  const nowMs = Date.now();

  const pendingSidecar = Array.isArray(prevSess?.pendingSidecarDispatches)
    ? prevSess.pendingSidecarDispatches.filter((item) => (
        item && item.id && item.text && Number(item.at || 0) > 0 && (nowMs - Number(item.at || 0)) <= 180_000
      ))
    : [];
  const headPending = invocationNum === 1 ? (pendingSidecar[0] || null) : null;
  const isNewPayloadUserInput = Boolean(cleanPayloadInput && cleanPayloadInput !== (prevSess?.lastRawUserInput || ''));
  const isFreshDesktopTranscriptStep = Boolean(
    transcriptInfo.hasTranscript
    && !transcriptInfo.isSidecarInput
    && !transcriptInfo.isMidTurnToolContinuation
    && transcriptInfo.latestInputStepIndex > Number(prevSess?.lastInputStepIndex ?? -1)
    && transcriptInfo.latestInputText,
  );
  const transcriptSidecarTurnKey = (
    transcriptInfo.hasTranscript
    && transcriptInfo.isSidecarInput
    && transcriptInfo.latestInputStepIndex >= 0
    && transcriptInfo.latestInputText
  )
    ? `step-${transcriptInfo.latestInputStepIndex}:${transcriptInfo.latestInputText.slice(0, 80)}`
    : '';
  const isUnansweredTranscriptSidecar = Boolean(
    transcriptSidecarTurnKey
    && !transcriptInfo.isMidTurnToolContinuation
    && (!prevSess || prevSess.lastInjectedTurnKey !== transcriptSidecarTurnKey),
  );
  const transcriptMatchesPending = Boolean(
    headPending
    && isUnansweredTranscriptSidecar
    && transcriptInfo.latestInputText.slice(0, 80) === headPending.text.slice(0, 80),
  );

  // Sidecar.sendMessage writes a SYSTEM_MESSAGE to transcript.jsonl asynchronously while payload.lastUserInput
  // stays at the previous desktop input. Use the Sidecar handoff queue whenever transcript.jsonl hasn't flushed yet,
  // while letting an unanswered flushed Sidecar step or a genuinely new desktop USER_INPUT win cleanly.
  let effectiveInput = '';
  let turnKey = '';
  let usedPendingDispatch = false;
  let consumedSidecarDispatchId = '';

  if (transcriptMatchesPending) {
    effectiveInput = transcriptInfo.latestInputText;
    consumedSidecarDispatchId = headPending.id;
    turnKey = transcriptSidecarTurnKey;
  } else if (isUnansweredTranscriptSidecar) {
    effectiveInput = transcriptInfo.latestInputText;
    turnKey = transcriptSidecarTurnKey;
  } else if (isNewPayloadUserInput) {
    effectiveInput = cleanPayloadInput;
    turnKey = isFreshDesktopTranscriptStep
      ? `step-${transcriptInfo.latestInputStepIndex}:${effectiveInput.slice(0, 80)}`
      : `${payload.initialNumSteps ?? ''}:${effectiveInput.slice(0, 80)}`;
  } else if (isFreshDesktopTranscriptStep) {
    effectiveInput = transcriptInfo.latestInputText;
    turnKey = `step-${transcriptInfo.latestInputStepIndex}:${effectiveInput.slice(0, 80)}`;
  } else if (headPending) {
    effectiveInput = headPending.text;
    usedPendingDispatch = true;
    consumedSidecarDispatchId = headPending.id;
    turnKey = `sidecar-${headPending.id}`;
  } else {
    effectiveInput = (transcriptInfo.hasTranscript && transcriptInfo.isSidecarInput && transcriptInfo.latestInputText)
      ? transcriptInfo.latestInputText
      : (cleanPayloadInput || transcriptInfo.latestInputText || '');
    turnKey = (transcriptInfo.hasTranscript && transcriptInfo.latestInputStepIndex >= 0)
      ? `step-${transcriptInfo.latestInputStepIndex}:${effectiveInput.slice(0, 80)}`
      : `${payload.initialNumSteps ?? ''}:${effectiveInput.slice(0, 80)}`;
  }

  const sourceKind = classifyInputSource(effectiveInput);
  const isMidTurnContinuation =
    invocationNum > 1 ||
    (!usedPendingDispatch && Boolean(prevSess && prevSess.lastInjectedTurnKey === turnKey && turnKey !== ':')) ||
    Boolean(transcriptInfo.isMidTurnToolContinuation && !isNewPayloadUserInput && !usedPendingDispatch);

  const persona = resolvePersona({ root: ROOT, sessionId: sid });
  const personaHash = computePersonaHash(persona);
  const moodCfgNow = loadMoodConfig(ROOT);
  const { policy: memPolicyNow, storageError } = loadMemoryContext(ROOT);
  if (storageError) appendLogLine(LOG, storageError);
  const spCfgNow = loadSpeakUpConfig(ROOT);
  const promptOverridesNow = loadPromptOverrides(ROOT);
  const rulesHash = computeRulesHash(moodCfgNow, memPolicyNow, spCfgNow, promptOverridesNow);
  const canInjectTurn = !isMidTurnContinuation && sourceKind !== 'xingxi-pickup';
  const needsStartupInject = canInjectTurn && !prevSess?.hasInjectedStartupContext;
  const compactedSinceLastTurn = Boolean(
    canInjectTurn
    && !needsStartupInject
    && transcriptInfo.hasTranscript
    && (
      (transcriptInfo.checkpointCount > Number(prevSess?.lastSeenCheckpointCount || 0))
      || (transcriptInfo.latestCheckpointStepIndex > Number(prevSess?.lastSeenCheckpointStepIndex ?? -1))
    ),
  );
  const personaChanged = Boolean(prevSess?.injectedPersonaHash && prevSess.injectedPersonaHash !== personaHash);
  const needsPersonaInject = Boolean(
    persona.effectiveText &&
    canInjectTurn &&
    (needsStartupInject || compactedSinceLastTurn || prevSess?.injectedPersonaHash !== personaHash),
  );
  const rulesChanged = Boolean(prevSess?.hasInjectedStaticRules && prevSess?.injectedRulesHash !== rulesHash);
  const needsStaticRules = canInjectTurn && (!prevSess?.hasInjectedStaticRules || personaChanged || needsStartupInject || rulesChanged);

  if (needsStartupInject) {
    ensureXingxiArchive(ROOT);
  }

  const isUserTurn = sourceKind === 'user' || sourceKind === 'telegram';
  const cleanHumanInput = sourceKind === 'telegram' ? extractTelegramCleanUserText(effectiveInput) : effectiveInput;

  registerProjectConversation(
    {
      conversationId: sid,
      workspacePaths: payload.workspacePaths,
      cwd: payload.cwd,
      transcriptPath: payload.transcriptPath,
      modelName: payload.modelName,
      sourceKind,
      lastUserMessageAt: isUserTurn && !isMidTurnContinuation ? Date.now() : 0,
      lastDesktopMessageAt: sourceKind === 'user' && !isMidTurnContinuation ? Date.now() : 0,
      turnStartedAt: !isMidTurnContinuation ? Date.now() : 0,
      turnKey: !isMidTurnContinuation ? turnKey : undefined,
      lastRawUserInput: !isMidTurnContinuation && sourceKind === 'user' ? cleanPayloadInput : undefined,
      lastInputStepIndex: !isMidTurnContinuation && !usedPendingDispatch && transcriptInfo.latestInputStepIndex >= 0
        ? transcriptInfo.latestInputStepIndex
        : undefined,
      consumeSidecarDispatchId: !isMidTurnContinuation ? consumedSidecarDispatchId : '',
      injectedPersonaHash: canInjectTurn ? personaHash : undefined,
      hasInjectedStaticRules: canInjectTurn ? true : undefined,
      hasInjectedStartupContext: canInjectTurn ? true : undefined,
      injectedRulesHash: canInjectTurn ? rulesHash : undefined,
      lastSeenCheckpointCount: canInjectTurn && transcriptInfo.hasTranscript ? transcriptInfo.checkpointCount : undefined,
      lastSeenCheckpointStepIndex: canInjectTurn && transcriptInfo.hasTranscript ? transcriptInfo.latestCheckpointStepIndex : undefined,
    },
    ROOT,
  );

  const isKeepSleepingInput = isKeepSleepingMessage(cleanHumanInput);

  if (!isMidTurnContinuation && isUserTurn) {
    noteUserSpokeForSpeakUp(ROOT, Date.now(), {
      isNewSession: needsStartupInject,
      keepSleeping: isKeepSleepingInput,
    });
  }

  let nestState = loadNestState(ROOT);
  let wokeByChat = false;
  if (!isMidTurnContinuation && isUserTurn && nestState.sleeping && !isKeepSleepingInput) {
    const woke = wakeFromSleep(ROOT, {
      reason: 'user-chat',
      label: '聽到你的聲音揉揉眼醒來，正準備回你話…',
      wakeNote: resolvePrompt('nest.wakeByChatNote', null, ROOT),
    });
    wokeByChat = woke.woke;
    nestState = woke.state;
  }

  const shortPreview = cleanHumanInput.replace(/\s+/g, ' ').slice(0, 18);
  if (nestState.sleeping) {
    setNestActivity(
      {
        phase: 'sleeping',
        label: sourceKind === 'nest-event'
          ? '在睡夢裡迷迷糊糊感受到了… zzZ'
          : sourceKind === 'xingxi-pickup'
            ? '在睡夢裡悄悄把今天收進星汐記憶卡… zzZ'
            : '在被窩裡迷糊聽見輕聲呼喚… zzZ',
      },
      ROOT,
    );
  } else if (!isMidTurnContinuation) {
    setNestActivity(
      {
        phase: 'thinking',
        label: wokeByChat
          ? '聽到你說話揉著眼睛醒來，正想怎麼回你…'
          : sourceKind === 'speak-up'
            ? '正準備主動過去跟你說句話…'
            : sourceKind === 'xingxi-pickup'
              ? '正在悄悄整理今天的美好與星汐記憶卡…'
              : sourceKind === 'nest-event'
                ? '感受到貓窩裡的互動，正開心地想回應你…'
                : sourceKind === 'telegram'
                  ? (shortPreview ? `收到 Telegram：「${shortPreview}${cleanHumanInput.length > 18 ? '…' : ''}」` : '收到你在 Telegram 傳來的訊息…')
                  : shortPreview
                    ? `在想「${shortPreview}${cleanHumanInput.length > 18 ? '…' : ''}」`
                    : '在思考要怎麼回覆你…',
      },
      ROOT,
    );
  }

  if (isMidTurnContinuation) {
    writeHookOutput({});
    return;
  }

  const sections = [];

  // 1. Startup Xingxi Memory Card + recent 3 days of diaries + wiki catalog (once per session on Turn 1)
  if (needsStartupInject) {
    const startupMem = buildSessionStartupContext(ROOT);
    if (startupMem) sections.push(startupMem);
  }

  // 2. Fish Memory recall (only on genuine human dialogue or nest event, never on speak-up / work / xingxi-pickup)
  if (!storageError && cleanHumanInput && (isUserTurn || sourceKind === 'nest-event')) {
    const recalled = recallMemories(cleanHumanInput, {
      root: ROOT,
      recordSample: isUserTurn,
      saveTrace: isUserTurn,
    });
    if (recalled.rendered) sections.push(recalled.rendered);
  }

  // 3. Compact in-conversation tool reference & status (placed BEFORE Persona so character voice anchors at the end)
  if (needsStartupInject) {
    const moodSnap = getMoodSnapshot({ root: ROOT });
    const moodCfg = loadMoodConfig(ROOT);
    const judgeRule = buildInChatMoodRule(moodCfg);
    if (judgeRule) sections.push(judgeRule);
    const memRule = buildInChatMemoryRule(ROOT, {
      ownerName: moodSnap.config?.ownerName,
      selfName: moodSnap.config?.selfName,
    });
    if (memRule) sections.push(memRule);
    const wikiRule = resolvePrompt('xingxi.wikiRule', { wikiDir: getWikiDir(ROOT) }, ROOT);
    if (wikiRule) sections.push(wikiRule);
    const spRule = buildInChatSpeakUpRule(ROOT);
    if (spRule) sections.push(spRule);
    const spStatus = buildStartupSpeakUpStateSummary(ROOT, Date.now());
    if (spStatus) sections.push(spStatus);
    const nest = getNestSnapshot(ROOT, moodSnap.mood, Date.now(), moodSnap.dims);
    sections.push(
      resolvePrompt(
        'nest.startupStatusLine',
        {
          bondLevel: nest.bondLevel,
          bond: nest.bond,
          todayCareCount: nest.todayCareCount || 0,
          sleepTag: nest.sleeping ? '｜打盹中' : '',
          pendingTag: nest.pendingCount ? `｜待帶入互動 ${nest.pendingCount} 項` : '',
        },
        ROOT,
      ),
    );
  } else if (needsStaticRules) {
    const moodCfg = loadMoodConfig(ROOT);
    const judgeRule = buildInChatMoodRule(moodCfg);
    if (judgeRule) sections.push(judgeRule);
    const memRule = buildInChatMemoryRule(ROOT, {
      ownerName: moodCfg.ownerName,
      selfName: moodCfg.selfName,
    });
    if (memRule) sections.push(memRule);
    const wikiRule = resolvePrompt('xingxi.wikiRule', { wikiDir: getWikiDir(ROOT) }, ROOT);
    if (wikiRule) sections.push(wikiRule);
    const spRule = buildInChatSpeakUpRule(ROOT);
    if (spRule) sections.push(spRule);
    const spStatus = buildStartupSpeakUpStateSummary(ROOT, Date.now());
    if (spStatus) sections.push(spStatus);
  }

  // 4. One-shot Feiyu Mood shift injection
  const moodInject = consumeMoodInjection({ root: ROOT, consume: true });
  if (moodInject.inject) {
    sections.push(moodInject.inject);
  }

  // 5. Drain Cat Nest UI interactions into conversation turn (silent on ordinary turns when no action pending)
  const nestCtx = consumePendingNestContext(ROOT, { consume: true });
  if (nestCtx.text) {
    sections.push(nestCtx.text);
  }

  // 6. Situational autonomous-scheduling / self-restraint cue on transitional user turns
  if (canInjectTurn && isUserTurn && !needsStartupInject && !needsStaticRules) {
    const proactiveCue = buildProactivePlanCue(ROOT, cleanHumanInput, Date.now());
    if (proactiveCue) sections.push(proactiveCue);
  }

  // 7. Project-only Persona + Live Mood Anchor LAST (closest to the user's message so character voice dominates;
  //    auto-refreshed on Turn 1, persona switch, or right after CHECKPOINT context compaction).
  if (needsPersonaInject) {
    sections.push(persona.effectiveText);
  } else if (needsStartupInject) {
    sections.push(resolvePrompt('startup.noPersonaFallback', null, ROOT));
  }
  if (needsStartupInject || compactedSinceLastTurn) {
    const moodAnchor = buildSessionMoodAnchor(ROOT);
    if (moodAnchor) sections.push(moodAnchor);
  }

  if (!sections.length) {
    writeHookOutput({});
    return;
  }

  appendLogLine(
    LOG,
    `PreInvocation ok: sid=${sid} src=${sourceKind} startup=${needsStartupInject ? 1 : 0} persona=${needsPersonaInject ? 1 : 0} compacted=${compactedSinceLastTurn ? 1 : 0} rules=${needsStaticRules ? 1 : 0} sections=${sections.length}`,
  );
  writeHookOutput(injectSystemContext(sections.join('\n\n')));
}

main();
