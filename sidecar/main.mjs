/**
 * @fileoverview Background entry point for the `Gemini-chan 貓窩` Antigravity Sidecar.
 *
 * Hosts:
 * - Web UI & API server via `sidecar_sdk` `SidecarApp`
 * - Background `dsh-speak-up` periodic dice ticker (strictly restricted to verified
 *   `gemini_cat` conversations)
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { archiveEnabled } from '../core/archive.mjs';
import { classifyInputSource, getFullStateSnapshot } from '../core/bridge.mjs';
import { maybeRefreshFreshFeed } from '../core/fresh-browse.mjs';
import { loadMoodState } from '../core/mood.mjs';
import {
  enqueuePendingSidecarDispatch,
  noteSessionUserSpeech,
  removePendingSidecarDispatch,
} from '../core/sessions.mjs';
import {
  executeSpeakUpTick,
  isKeepSleepingMessage,
  loadSpeakUpConfig,
  noteUserSpokeForSpeakUp,
  saveSpeakUpConfig,
} from '../core/speak-up.mjs';
import {
  extractTelegramCleanUserText,
  flushTelegramOutbox,
  loadTelegramConfig,
  loadTelegramState,
  pollTelegramOnce,
  touchTelegramSidecarAlive,
} from '../core/telegram.mjs';
import { appendLogLine, getDataPaths, getProjectRoot, readTextSafe, writeTextAtomic } from '../core/storage.mjs';
import { ensureXingxiArchive, executeXingxiPickup } from '../core/xingxi.mjs';
import { observeAgyExit } from './lifecycle.mjs';
import { registerSidecarRoutes } from './routes.mjs';

async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch {
    const sdkPath =
      process.env.SIDECAR_SDK_PATH ||
      join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs');
    const fallbackUrl = pathToFileURL(sdkPath).href;
    return await import(fallbackUrl);
  }
}

const ROOT = getProjectRoot();
const LOG_PATH = `${getDataPaths(ROOT).runtimeDir}/sidecar.log`;

async function start() {
  ensureXingxiArchive(ROOT);
  const { SidecarApp, Response } = await loadSidecarSdk();
  const app = new SidecarApp();

  const sendToConversation = async (conversationId, text) => {
    appendLogLine(LOG_PATH, `Sending message to gemini_cat conversation ${conversationId.slice(-8)}`);
    const dispatchId = enqueuePendingSidecarDispatch(conversationId, text, {
      sourceKind: classifyInputSource(text),
      now: Date.now(),
      root: ROOT,
    });
    try {
      return await app.sendMessage(conversationId, text);
    } catch (err) {
      if (dispatchId) removePendingSidecarDispatch(conversationId, dispatchId, ROOT);
      throw err;
    }
  };

  registerSidecarRoutes(app, Response, { root: ROOT, sendMessageFn: sendToConversation });
  await app.run();

  // Windows 可能在 AGY 退出後留下側欄。只有最後成功啟動的側欄負責背景工作。
  // 不強制關閉其他視窗的 UI，避免觸發 AGY 自動重啟。
  const ownerPath = join(getDataPaths(ROOT).runtimeDir, 'sidecar-owner');
  const owner = randomUUID();
  writeTextAtomic(ownerPath, owner, { allowDirectWrite: false });
  let stopping = false;
  const isOwner = () => !stopping && readTextSafe(ownerPath, '') === owner;
  observeAgyExit(() => {
    stopping = true;
    appendLogLine(LOG_PATH, 'AGY host exited; stopping sidecar after pending requests');
    // 不強制中斷送到一半的請求，等工作程序釋放收發鎖後自然退出。
    app.close().catch(() => appendLogLine(LOG_PATH, 'Sidecar close failed'));
  }, { unavailable: () => appendLogLine(LOG_PATH, 'Host PID unavailable; using sidecar ownership only') });

  // Background Speak-Up + Mood passive decay scheduler (runs safely every 60s)
  const tickTimer = setInterval(async () => {
    try {
      if (!isOwner()) return;
      // Passive mood decay refresh (locked read-decay-write inside loadMoodState)
      const nowMs = Date.now();
      loadMoodState({ root: ROOT, now: nowMs, persist: true });

      const spCfg = loadSpeakUpConfig(ROOT);
      const snap = getFullStateSnapshot({ root: ROOT, now: nowMs });
      const activeEntry = snap.verifiedConversations.find((c) => c.conversationId === snap.activeConversationId)
        || snap.verifiedConversations[snap.verifiedConversations.length - 1]
        || null;

      let targetEntry = null;
      if (spCfg.followActive) {
        targetEntry = activeEntry;
      } else if (spCfg.targetConversations.length) {
        const picked = snap.verifiedConversations.filter((c) => spCfg.targetConversations.includes(c.conversationId));
        targetEntry = picked.length ? picked[Math.floor(Math.random() * picked.length)] : null;
      }

      // Scheduled Xingxi pickup & diary archival (independent of Speak-Up enabled toggle)
      const xingxiTarget = activeEntry || targetEntry;
      const xingxiRes = await executeXingxiPickup({
        root: ROOT,
        trigger: 'scheduled',
        now: new Date(nowMs),
        targetConvId: xingxiTarget?.conversationId || '',
        sender: sendToConversation,
      });

      // Background fresh-browse refresh (at most twice/day inside configured windows, opt-in only)
      if (spCfg.enabled && spCfg.freshBrowse?.enabled) {
        try {
          const fbRes = await maybeRefreshFreshFeed({
            root: ROOT,
            config: spCfg.freshBrowse,
            timezone: spCfg.timezone,
            nowMs,
          });
          if (fbRes?.resolvedWeatherCoords && !spCfg.freshBrowse.weatherResolvedCity) {
            saveSpeakUpConfig(
              {
                freshBrowse: {
                  weatherLat: fbRes.resolvedWeatherCoords.lat,
                  weatherLon: fbRes.resolvedWeatherCoords.lon,
                  weatherResolvedCity: fbRes.resolvedWeatherCoords.city,
                  weatherResolvedLabel: fbRes.resolvedWeatherCoords.resolvedLabel || '',
                },
              },
              ROOT,
            );
          }
        } catch (err) {
          appendLogLine(LOG_PATH, `Fresh browse refresh error: ${err?.message || err}`);
        }
      }

      // Check Speak-Up (AI-scheduled plans & jittered routines checked every 60s; dice fallback obeys intervalMinutes)
      if (!isOwner() || !spCfg.enabled || !targetEntry || xingxiRes?.action === 'dispatched') return;

      const tgState = loadTelegramState(ROOT);
      const effectiveLastSpeechAt = Math.max(
        Number(targetEntry.lastUserSpeechAt || 0),
        Number(tgState.lastReceivedAt || 0),
      );
      await executeSpeakUpTick({
        root: ROOT,
        now: new Date(nowMs),
        lastUserSpeechAt: effectiveLastSpeechAt,
        targetConvId: targetEntry.conversationId,
        sender: sendToConversation,
      });
    } catch (err) {
      appendLogLine(LOG_PATH, `Scheduler tick error: ${err?.message || err}`);
    }
  }, 60000);
  tickTimer.unref?.();

  // Fast outbox worker & heartbeat (flushes queued Telegram replies within ~1.5s, zero network when idle)
  let lastHeartbeatAt = 0;
  const outboxTimer = setInterval(async () => {
    try {
      if (!isOwner()) return;
      const nowMs = Date.now();
      if (nowMs - lastHeartbeatAt >= 10_000) {
        touchTelegramSidecarAlive(ROOT, nowMs);
        lastHeartbeatAt = nowMs;
      }
      await flushTelegramOutbox(ROOT, { now: nowMs });
    } catch (err) {
      appendLogLine(LOG_PATH, `Telegram outbox error: ${err?.message || err}`);
    }
  }, 1500);
  outboxTimer.unref?.();

  // Sequential Telegram Long-Polling loop (no concurrent overlapping getUpdates calls)
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  const dispatchTelegramTurn = async (formattedText) => {
    const tgCfg = loadTelegramConfig(ROOT);
    const snap = getFullStateSnapshot({ root: ROOT });
    let targetId = '';
    if (!tgCfg.followActive && tgCfg.targetConversationId) {
      const found = snap.verifiedConversations.find((c) => c.conversationId === tgCfg.targetConversationId);
      if (!found) throw new Error('指定的目標 gemini_cat 對話尚未在線或無效');
      targetId = found.conversationId;
    } else {
      const activeEntry = snap.verifiedConversations.find((c) => c.conversationId === snap.activeConversationId)
        || snap.verifiedConversations[snap.verifiedConversations.length - 1]
        || null;
      targetId = activeEntry?.conversationId || '';
    }

    const recordTelegramUserSpoke = (convId) => {
      const spokenAt = Date.now();
      if (convId) {
        noteSessionUserSpeech(convId, { at: spokenAt, isDesktop: false, root: ROOT });
      }
      noteUserSpokeForSpeakUp(ROOT, spokenAt, {
        keepSleeping: isKeepSleepingMessage(extractTelegramCleanUserText(formattedText)),
      });
    };

    if (!targetId) {
      if (tgCfg.followActive && typeof app.startConversation === 'function') {
        appendLogLine(LOG_PATH, 'No existing gemini_cat session; starting new conversation for Telegram message');
        const started = await app.startConversation(formattedText, { model: 'flash' });
        recordTelegramUserSpoke('');
        return started;
      }
      throw new Error('找不到線上 gemini_cat 對話，請先在 Antigravity 開啟專案對話');
    }

    try {
      const res = await sendToConversation(targetId, formattedText);
      recordTelegramUserSpoke(targetId);
      return res;
    } catch (err) {
      // Single retry after brief pause if Antigravity was finishing a turn
      await sleepMs(2000);
      const res = await sendToConversation(targetId, formattedText);
      recordTelegramUserSpoke(targetId);
      return res;
    }
  };

  (async function runTelegramPollLoop() {
    touchTelegramSidecarAlive(ROOT);
    let backoffMs = 2000;
    while (!stopping) {
      try {
        if (!isOwner()) {
          await sleepMs(3000);
          continue;
        }
        const tgCfg = loadTelegramConfig(ROOT);
        if (!tgCfg.enabled || !tgCfg.botToken || !tgCfg.receiveEnabled) {
          backoffMs = 2000;
          await sleepMs(2000);
          continue;
        }
        const pollRes = await pollTelegramOnce(ROOT, {
          timeoutSec: 20,
          dispatchToConversation: dispatchTelegramTurn,
          isOwner,
        });
        if (pollRes?.busy) {
          await sleepMs(1000);
        } else if (pollRes?.ok) {
          backoffMs = 2000;
          await sleepMs(300);
        } else {
          await sleepMs(backoffMs);
          backoffMs = Math.min(30_000, Math.round(backoffMs * 1.8));
        }
      } catch (err) {
        appendLogLine(LOG_PATH, `Telegram poll loop error: ${err?.message || err}`);
        await sleepMs(backoffMs);
        backoffMs = Math.min(30_000, Math.round(backoffMs * 1.8));
      }
    }
  })();

  // 在獨立行程讀取歷史附件，避免阻塞面板和 Telegram 輪詢。
  let archiving = false;
  const refreshArchive = () => {
    if (!isOwner() || archiving || !archiveEnabled(ROOT)) return;
    archiving = true;
    execFile(process.execPath, [join(ROOT, 'scripts', 'archive.mjs'), 'sync'],
      { windowsHide: true, timeout: 300000 }, (err) => {
        archiving = false;
        if (err) appendLogLine(LOG_PATH, err.code === 2 ? 'Archive: incomplete sources' : 'Archive: sync failed');
      });
  };
  refreshArchive();
  setInterval(refreshArchive, 86400000).unref();
  appendLogLine(LOG_PATH, 'Gemini-chan Cat Nest Sidecar started');
}

start().catch((err) => {
  appendLogLine(LOG_PATH, `Sidecar startup fatal: ${err?.stack || err?.message || err}`);
  console.error(err);
  process.exit(1);
});
