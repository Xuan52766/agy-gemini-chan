import { archiveDir, auditArchive, syncArchive, verifyArchive } from '../core/archive.mjs';

const [command, arg] = process.argv.slice(2);
try {
  let result;
  if (command === 'enable' && arg) result = syncArchive({ enableFrom: arg, deep: true });
  else if (command === 'exclude-missing' && arg) result = syncArchive({ excludeMissing: arg });
  else if (command === 'sync') result = syncArchive({ deep: true });
  else if (command === 'verify') result = verifyArchive(arg || archiveDir());
  else if (command === 'audit') result = auditArchive();
  else throw new Error('usage');
  if (!result) throw new Error('disabled');
  console.log(JSON.stringify(result, null, 2));
  if (result.unavailable || result.issues?.length) process.exitCode = 2;
} catch (err) {
  console.error('典藏操作失敗', err.code || (err instanceof SyntaxError ? 'invalid-json' :
    /^[a-z-]+$/.test(err.message) ? err.message : 'unexpected-error'));
  process.exitCode = 1;
}
