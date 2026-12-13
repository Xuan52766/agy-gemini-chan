import { execFile } from 'node:child_process';
import { join } from 'node:path';

// Windows 上 node 可能經 cmd.exe 啟動。只辨識已知 AGY 啟動鏈，
// 不監看手動啟動的終端機，也不結束任何其他程序。
export function observeAgyExit(onExit, {
  platform = process.platform,
  parent = process.ppid,
  run = execFile,
  probe = pid => process.kill(pid, 0),
  every = setInterval,
  unavailable = () => {},
} = {}) {
  if (platform !== 'win32' || !Number.isSafeInteger(parent) || parent <= 0) return;
  const shell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const query = [
    "$ErrorActionPreference = 'Stop'",
    '$p = Get-CimInstance Win32_Process -Filter "ProcessId=' + parent + '"',
    'if ($p.Name -eq "cmd.exe") { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" }',
    'if ($p.Name -eq "language_server.exe") { $p.ProcessId }',
  ].join('\n');
  run(shell, ['-NoProfile', '-NonInteractive', '-Command', query],
    { windowsHide: true, timeout: 8000 }, (error, stdout) => {
      const pid = Number(stdout);
      if (error || !Number.isSafeInteger(pid) || pid <= 0) return unavailable();
      const timer = every(() => {
        try { probe(pid); }
        catch (err) {
          if (err.code !== 'ESRCH') return;
          clearInterval(timer);
          onExit();
        }
      }, 3000);
      timer.unref?.();
    });
}
