#!/usr/bin/env node
/**
 * @fileoverview CLI wrapper around `core/backup.mjs` for one-command local backups
 * and cloud-upload skills (single source of truth with Sidecar UI manual export).
 *
 * Usage:
 *   node scripts/backup.mjs [--out <dir>] [--json]
 */

import { createBackupArchive } from '../core/backup.mjs';
import { getProjectRoot } from '../core/storage.mjs';

function parseArgs(argv) {
  const opts = { outDir: '', json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outDir = argv[++i];
    } else if (arg.startsWith('--out=')) {
      opts.outDir = arg.slice('--out='.length);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const res = createBackupArchive(getProjectRoot(), {
  outDir: opts.outDir,
  redactSecrets: true,
  writeToDisk: true,
  includeBase64: false,
});

if (opts.json) {
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
} else {
  const kb = (res.zipBytes / 1024).toFixed(1);
  console.log(`✓ 備份完成（${res.fileCount} 份檔案，${kb} KB，已自動去敏 Telegram Bot Token）`);
  console.log(`  ZIP：${res.zipPath}`);
  console.log(`  清單：${res.manifestPath}`);
}
