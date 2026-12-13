/**
 * AGY 透過 call_mcp_tool 共用入口呼叫不同伺服器。
 * 只拒絕工作區不明或不符的伴侶請求，其他情況交回宿主原有權限流程。
 */
import { ensureInProjectScope, readHookInput, writeHookOutput } from './lib.mjs';

const payload = readHookInput();
const call = payload?.toolCall;
const server = call?.args?.ServerName ?? call?.args?.serverName;
const companion = call?.name === 'call_mcp_tool' && server === 'gemini-cat_companion';

if (companion && !ensureInProjectScope(payload)) {
  writeHookOutput({
    decision: 'deny',
    reason: 'Gemini-chan 只在貓窩為主要工作區時提供伴侶工具。',
  });
} else {
  // PreToolUse 必填 decision。ask 尊重宿主已記住的授權，不能用 allow 替其他工具授權。
  writeHookOutput({ decision: 'ask' });
}
