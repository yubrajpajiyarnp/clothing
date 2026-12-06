/**
 * Shared setup for one-off server scripts that run the app's REAL code:
 * loads the same env as the app, resolves "@/..." imports, and stubs the
 * auth guard so route errors surface unmasked. Import this first.
 */
import fs from 'fs';
import path from 'path';
import { register } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

// Same env the app gets: real env vars win, then .env files.
for (const file of ['.env.production.local', '.env.local', '.env.production', '.env']) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
if (!/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || '')) {
  console.error('DATABASE_URL (postgres) not found in env or .env files.');
  process.exit(1);
}

const guard = `export async function requireAuth(){return{user:globalThis.__diagUser}}
export function handleRouteError(e){throw e}`;
const loader = `
const ROOT=${JSON.stringify(pathToFileURL(root + '/').href)};
const GUARD=${JSON.stringify('data:text/javascript,' + encodeURIComponent(guard))};
export async function resolve(spec, ctx, next){
  if (spec==='@/lib/api-guard.js'||spec==='@/lib/api-guard') return {url:GUARD,shortCircuit:true};
  if (spec==='next/server') return next('next/server.js', ctx);
  if (spec.startsWith('@/')) { let p=spec.slice(2); if(!/\\.(m?js|jsx|json)$/.test(p)) p+='.js'; return next(new URL(p, ROOT).href, ctx); }
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(loader));

export const imp = (p) => import(pathToFileURL(path.join(root, p)).href);

const { default: Database } = await imp('lib/db/index.js');
const { getPool, pgTxStore } = await imp('lib/db/postgres.js');
export { Database };
export const db = Database.getInstance();

export function showError(e) {
  console.log('  FAILED:', e?.message);
  for (const k of ['code', 'detail', 'hint', 'table', 'column', 'constraint', 'where', 'status']) if (e?.[k]) console.log(`    ${k}: ${e[k]}`);
  console.log('   ', String(e?.stack || '').split('\n').slice(1, 6).join('\n    '));
}

/**
 * Run fn with every app query on ONE connection inside one transaction.
 * commit=false always rolls back. Returns { ok, value | error }.
 */
export async function inTransaction(fn, { commit = false } = {}) {
  const client = await getPool().connect();
  const realTx = db.transaction;
  db.transaction = (work) => work(db); // nested app transactions join ours
  try {
    await client.query('BEGIN');
    const value = await pgTxStore.run(client, fn);
    await client.query(commit ? 'COMMIT' : 'ROLLBACK');
    return { ok: true, value };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return { ok: false, error };
  } finally {
    db.transaction = realTx;
    client.release();
  }
}
