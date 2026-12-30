#!/usr/bin/env node
/**
 * GitHub Actions deploy for PrecisionSundial.com (DreamHost shared hosting).
 *
 * Run by .github/workflows/deploy.yml, only when someone starts that workflow by hand.
 * It expects `npm run build` to have produced dist/ already.
 *
 * What it does, in order (nothing on the server changes before step 6):
 *   1. Collects the release: everything in dist/ plus the PHP files in deploy-files.js,
 *      minus anything in CI_NEVER_TOUCH (.htaccess, secrets, uploads, logs, visitor-data.json).
 *   2. Connects over SSH (key or password from GitHub secrets; host key pinned when
 *      SSH_HOST_FINGERPRINT is set) and takes a lock outside the web root.
 *   3. Checks the live files: their SHA-256 must match the manifest the last deploy saved.
 *      On the first run (no manifest) it instead checks that live PHP and other source files
 *      match some version in git, so edits made on the server are never overwritten.
 *   4. Backs up every file it manages to a private, timestamped folder outside the web root,
 *      and verifies the copy by checksum.
 *   5. Stages new files outside the web root, verifies them by checksum, and runs `php -l`
 *      on the staged PHP with each PHP version the server has.
 *   6. Re-checks that production hasn't changed since the backup, then moves the staged files
 *      into place (build assets, then PHP, then index.html last), keeping permissions.
 *   7. Verifies: checksums over SSH, every static file over HTTPS, the gallery API, and a
 *      headless-Chrome load of the home page compared with a load taken before the deploy.
 *   8. On any failure after step 6 starts, rolls back automatically from the backup and
 *      verifies the rollback. On success, saves the new manifest.
 *
 * DEPLOY_ACTION=rollback undoes the most recent successful deploy from its backup.
 *
 * The repository is public, so its Actions logs are public: this script never prints the
 * host name, the login or anything from the server-only files it leaves alone.
 */

import { Client } from 'ssh2';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEPLOY_REMOTE_ROOT } from '../deploy-remote-path.js';
import { PHP_FILES, CI_NEVER_TOUCH, CI_NEVER_TOUCH_DIRS } from '../deploy-files.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(REPO_ROOT, 'dist');
const HIT_NOTIFIER_MARKER = 'initHitNotifier(';
const BACKUPS_TO_KEEP = 10;

// ---------------------------------------------------------------- configuration

const env = process.env;
const flag = (name) => /^(1|true|yes)$/i.test(env[name] ?? '');
const cfg = {
  action: (env.DEPLOY_ACTION || 'deploy').toLowerCase(),
  dryRun: flag('DRY_RUN'),
  firstRun: flag('FIRST_RUN'),
  force: flag('FORCE'),
  host: env.SSH_HOST,
  port: Number(env.SSH_PORT || 22),
  username: env.SSH_USER,
  privateKey: env.SSH_PRIVATE_KEY || undefined,
  password: env.SSH_PASSWORD || undefined,
  fingerprints: (env.SSH_HOST_FINGERPRINT || '').split(/[\s,]+/).filter(Boolean),
  remoteRoot: env.DEPLOY_REMOTE_ROOT || DEPLOY_REMOTE_ROOT,
  stateDir: env.DEPLOY_STATE_DIR || '', // default: $HOME/sundial-deploy-ci on the server
  siteUrl: (env.SITE_URL || 'https://precisionsundial.com').replace(/\/+$/, ''),
  smoke: env.SMOKE_TEST !== '0',
  commit: env.GITHUB_SHA || git(['rev-parse', 'HEAD']).toString().trim(),
  runUrl: env.GITHUB_RUN_ID
    ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
    : 'local run',
  reportPath: env.DEPLOY_REPORT || path.join(env.RUNNER_TEMP || '/tmp', 'deploy-report.json'),
};

const report = { action: cfg.action, dryRun: cfg.dryRun, commit: cfg.commit, run: cfg.runUrl, steps: [] };

function log(msg) { console.log(msg); }
function step(name) { log(`\n=== ${name}`); report.steps.push(name); }
function warn(msg) { console.log(`::warning::${msg}`); (report.warnings ??= []).push(msg); }
class Stop extends Error {} // a deliberate stop before anything on the server changed

// ---------------------------------------------------------------- small helpers

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; } // single-quote for sh
function git(args) {
  const r = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.toString()}`);
  return r.stdout;
}
function utcStamp() { return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); }
function isSafeRel(rel) {
  return rel && !rel.startsWith('/') && !rel.split('/').includes('..') && !/[\0\n\r\t]/.test(rel);
}
function neverTouch(rel) {
  const top = rel.split('/')[0];
  return CI_NEVER_TOUCH.has(rel) || CI_NEVER_TOUCH_DIRS.includes(top);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- SSH wrapper

class Remote {
  constructor() { this.conn = new Client(); this.sftpHandle = null; }

  connect() {
    return new Promise((resolve, reject) => {
      let seen = null;
      this.conn
        .on('ready', resolve)
        .on('error', (e) => reject(new Error(
          seen && cfg.fingerprints.length && !cfg.fingerprints.includes(seen)
            ? `The server's host key (${seen}) doesn't match SUNDIAL_SSH_HOST_FINGERPRINT. Nothing was changed.`
            : `SSH connection failed: ${e.message}`)))
        .connect({
          host: cfg.host, port: cfg.port, username: cfg.username,
          privateKey: cfg.privateKey, password: cfg.privateKey ? undefined : cfg.password,
          readyTimeout: 30000, keepaliveInterval: 15000,
          hostVerifier: (key) => {
            seen = 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
            this.hostFingerprint = seen;
            if (!cfg.fingerprints.length) return true; // checked after connecting, see main()
            return cfg.fingerprints.includes(seen);
          },
        });
    });
  }

  /** Run a shell command; resolves { code, stdout, stderr }. */
  exec(cmd, { input, allowFail = false } = {}) {
    return new Promise((resolve, reject) => {
      this.conn.exec(cmd, (err, stream) => {
        if (err) return reject(err);
        const out = [], errOut = [];
        stream.on('data', (d) => out.push(d));
        stream.stderr.on('data', (d) => errOut.push(d));
        stream.on('close', (code) => {
          const res = { code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(errOut).toString() };
          if (code !== 0 && !allowFail) {
            reject(new Error(`Remote command failed (exit ${code}): ${res.stderr.trim().slice(0, 2000)}`));
          } else resolve(res);
        });
        if (input !== undefined) stream.end(input); else stream.end();
      });
    });
  }

  async sftp() {
    if (this.sftpHandle) return this.sftpHandle;
    this.sftpHandle = await new Promise((res, rej) => this.conn.sftp((e, s) => (e ? rej(e) : res(s))));
    return this.sftpHandle;
  }
  async readFile(p) { const s = await this.sftp(); return new Promise((res, rej) => s.readFile(p, (e, d) => (e ? rej(e) : res(d)))); }
  async writeFile(p, data) { const s = await this.sftp(); return new Promise((res, rej) => s.writeFile(p, data, (e) => (e ? rej(e) : res()))); }
  async exists(p) { return (await this.exec(`test -e ${sq(p)}`, { allowFail: true })).code === 0; }

  /** SHA-256 of each relative path under dir; missing files are simply absent from the map. */
  async hashes(dir, rels) {
    const map = new Map();
    if (!rels.length) return map;
    const res = await this.exec(`cd ${sq(dir)} && xargs -0 -r sha256sum -- 2>/dev/null; true`, { input: rels.join('\0') + '\0' });
    for (const line of res.stdout.split('\n')) {
      const m = line.match(/^\\?([0-9a-f]{64}) [ *](.+)$/);
      if (m) map.set(m[2], m[1]);
    }
    return map;
  }

  end() { try { this.conn.end(); } catch { /* ignore */ } }
}

// ---------------------------------------------------------------- the release (what we deploy)

function walk(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, base, out);
    else if (ent.isFile()) out.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return out;
}

/** Map rel -> { content: Buffer, hash, kind: 'asset'|'php'|'index', source: repo path or null } */
function collectRelease() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Stop('dist/index.html is missing. Run npm run build first.');
  const rel = new Map();
  for (const r of walk(DIST)) {
    if (neverTouch(r)) continue; // e.g. visitor-data.json: the live copy is newer than git's
    const content = fs.readFileSync(path.join(DIST, r));
    const fromPublic = fs.existsSync(path.join(REPO_ROOT, 'public', r)) ? `public/${r}` : null;
    rel.set(r, { content, kind: r === 'index.html' ? 'index' : 'asset', source: fromPublic });
  }
  for (const f of PHP_FILES) {
    if (neverTouch(f)) continue; // .htaccess and email-config.php live only on the server
    const abs = path.join(REPO_ROOT, f);
    if (!fs.existsSync(abs)) { warn(`${f} is listed in deploy-files.js but isn't in the repo; skipped.`); continue; }
    rel.set(f, { content: fs.readFileSync(abs), kind: 'php', source: f });
  }
  for (const [r, f] of rel) {
    if (!isSafeRel(r)) throw new Stop(`Refusing an unsafe file name in the release: ${JSON.stringify(r)}`);
    f.hash = sha256(f.content);
  }
  const index = rel.get('index.html').content.toString();
  if (!index.includes(HIT_NOTIFIER_MARKER)) {
    throw new Stop('The built index.html has lost the visitor-notifier snippet (initHitNotifier). Nothing was deployed.');
  }
  return rel;
}

/** Normalized (CR-stripped) SHA-256 of every committed version of a repo file. */
const historyCache = new Map();
function committedHashes(source) {
  if (historyCache.has(source)) return historyCache.get(source);
  const set = new Set();
  const commits = git(['rev-list', '--all', '--', source]).toString().split('\n').filter(Boolean);
  for (const c of commits) {
    const r = spawnSync('git', ['show', `${c}:${source}`], { cwd: REPO_ROOT, maxBuffer: 256 * 1024 * 1024 });
    if (r.status === 0) set.add(sha256(stripCR(r.stdout)));
  }
  historyCache.set(source, set);
  return set;
}
function stripCR(buf) { return Buffer.from(buf.toString('latin1').replace(/\r/g, ''), 'latin1'); }
function matchesGit(source, liveContent) { return source ? committedHashes(source).has(sha256(stripCR(liveContent))) : null; }

// ---------------------------------------------------------------- server state (manifest, lock, backups)

async function resolveDirs(remote) {
  const home = (await remote.exec('printf %s "$HOME"')).stdout.trim();
  const stateDir = cfg.stateDir || `${home}/sundial-deploy-ci`;
  const root = cfg.remoteRoot;
  if ((await remote.exec(`test -d ${sq(root)}`, { allowFail: true })).code !== 0) {
    throw new Stop('The site folder from deploy-remote-path.js does not exist on the server. Nothing was changed.');
  }
  await remote.exec(`mkdir -p ${sq(stateDir)}/backups && chmod 700 ${sq(stateDir)}`);
  const real = (await remote.exec(`readlink -f ${sq(root)}; readlink -f ${sq(stateDir)}`)).stdout.trim().split('\n');
  if (real[1] === real[0] || real[1].startsWith(real[0] + '/')) {
    throw new Stop('The deploy state folder must be outside the web root. Nothing was changed.');
  }
  const devs = (await remote.exec(`stat -c %d ${sq(root)} ${sq(stateDir)}`)).stdout.trim().split('\n');
  return { root: real[0], stateDir: real[1], sameFs: devs[0] === devs[1] };
}

async function takeLock(remote, stateDir) {
  const lock = `${stateDir}/lock`;
  const r = await remote.exec(
    `if mkdir ${sq(lock)} 2>/dev/null; then echo ok; ` +
    `elif [ -n "$(find ${sq(lock)} -maxdepth 0 -mmin +120)" ]; then rm -rf ${sq(lock)} && mkdir ${sq(lock)} && echo stale; ` +
    `else echo busy; fi`);
  const state = r.stdout.trim();
  if (state === 'busy') throw new Stop('Another deploy holds the lock on the server (less than 2 hours old). Nothing was changed.');
  if (state === 'stale') warn('Removed a deploy lock older than 2 hours.');
  await remote.writeFile(`${lock}/owner`, `${cfg.runUrl}\n${new Date().toISOString()}\n`);
  return async () => { await remote.exec(`rm -rf ${sq(lock)}`, { allowFail: true }); };
}

async function readJson(remote, p) {
  if (!(await remote.exists(p))) return null;
  return JSON.parse((await remote.readFile(p)).toString());
}
async function writeJsonAtomic(remote, p, obj) {
  const tmp = `${p}.tmp-${process.pid}`;
  await remote.writeFile(tmp, JSON.stringify(obj, null, 2) + '\n');
  await remote.exec(`chmod 600 ${sq(tmp)} && mv -f ${sq(tmp)} ${sq(p)}`);
}

/** Files in the web root that the deploy doesn't manage, with size and mtime, for a before/after check. */
async function unmanagedSnapshot(remote, root, managed) {
  const prunes = CI_NEVER_TOUCH_DIRS.map((d) => `-path ./${d}`).join(' -o ');
  const res = await remote.exec(`cd ${sq(root)} && find . \\( ${prunes} \\) -prune -o -type f -printf '%P\\t%s\\t%T@\\n'`);
  const snap = new Map();
  for (const line of res.stdout.split('\n')) {
    const [p, size, mtime] = line.split('\t');
    if (p && !managed.has(p) && !p.includes('.deploy-tmp-')) snap.set(p, `${size}:${mtime}`);
  }
  return snap;
}

// ---------------------------------------------------------------- smoke test (headless Chrome)

function smokeTest(label) {
  if (!cfg.smoke) return null;
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'ci-smoke.mjs'), cfg.siteUrl],
    { encoding: 'utf8', timeout: 180000, env: { ...process.env, SMOKE_SCREENSHOT: label === 'after deploy' ? (env.SMOKE_SCREENSHOT || '') : '' } });
  const line = (r.stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).pop();
  if (!line) {
    warn(`Headless-browser check (${label}) could not run: ${(r.stderr || r.error?.message || '').slice(0, 500)}`);
    return null;
  }
  const res = JSON.parse(line);
  log(`Headless Chrome (${label}): title "${res.title}", app rendered: ${res.rendered}, ` +
      `page errors: ${res.pageErrors.length}, failed same-site requests: ${res.badResponses.length}`);
  return res;
}

function compareSmoke(before, after) {
  if (!after) return cfg.smoke && before ? ['the headless-browser check could not run after the deploy'] : [];
  const problems = [];
  if (!after.rendered) problems.push('the app did not render in headless Chrome');
  if (!/sundial/i.test(after.title)) problems.push(`unexpected page title "${after.title}"`);
  const known = new Set([...(before?.pageErrors ?? []), ...(before?.badResponses ?? [])]);
  for (const e of [...after.pageErrors, ...after.badResponses]) if (!known.has(e)) problems.push(`new error: ${e}`);
  return problems;
}

// ---------------------------------------------------------------- HTTPS verification

async function fetchBuf(url) {
  const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'sundial-deploy-check' }, redirect: 'follow' });
  return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
}

async function verifyHttps(release, stamp) {
  const problems = [];
  const targets = [...release].filter(([, f]) => f.kind !== 'php').map(([r, f]) => [r, f.hash]);
  targets.push(['', release.get('index.html').hash]); // the home page itself
  let i = 0;
  async function worker() {
    while (i < targets.length) {
      const [r, hash] = targets[i++];
      const url = `${cfg.siteUrl}/${r.split('/').map(encodeURIComponent).join('/')}?deploy=${stamp}`;
      let last = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const { status, buf } = await fetchBuf(url);
          if (status === 200 && sha256(buf) === hash) { last = ''; break; }
          last = status === 200 ? 'content differs from the build' : `HTTP ${status}`;
        } catch (e) { last = e.message; }
        await sleep(2000);
      }
      if (last) problems.push(`/${r}: ${last}`);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));

  return problems;
}

/** The gallery API runs PHP and needs the database, so check its shape rather than a checksum. */
async function galleryCheck(stamp) {
  try {
    const { status, buf } = await fetchBuf(`${cfg.siteUrl}/gallery-photos.php?deploy=${stamp}`);
    if (status !== 200) return `gallery API: HTTP ${status}`;
    const data = JSON.parse(buf.toString());
    if (!Array.isArray(data.photos)) return 'gallery API: no photos list';
    if (data.photos.some((p) => !('media_type' in p) || !('image_src' in p))) return 'gallery API: photos lack media_type/image_src';
    log(`Gallery API OK (${data.photos.length} photos and videos).`);
    return null;
  } catch (e) { return `gallery API: ${e.message}`; }
}

// ---------------------------------------------------------------- rollback

async function rollback(remote, root, bdir, plan) {
  step('Rolling back from the backup');
  const lines = ['set -e'];
  for (const r of plan.restore) {
    const tmp = `${root}/${path.posix.dirname(r)}/.deploy-tmp-rollback-${path.posix.basename(r)}`;
    lines.push(`mkdir -p ${sq(path.posix.dirname(`${root}/${r}`))}`,
      `cp -p ${sq(`${bdir}/files/${r}`)} ${sq(tmp)}`, `mv -f ${sq(tmp)} ${sq(`${root}/${r}`)}`);
  }
  for (const r of plan.added) lines.push(`rm -f -- ${sq(`${root}/${r}`)}`);
  await remote.exec('sh -s', { input: lines.join('\n') + '\n' });

  const touched = [...plan.restore, ...plan.added];
  const now = await remote.hashes(root, touched);
  const bad = touched.filter((r) => (plan.before[r] ?? null) !== (now.get(r) ?? null));
  if (bad.length) throw new Error(`Rollback verification failed for: ${bad.join(', ')}. The backup is in ${bdir}.`);
  log(`Rollback verified: ${plan.restore.length} files restored, ${plan.added.length} new files removed.`);
}

// ---------------------------------------------------------------- deploy

async function deploy(remote) {
  step('Collecting the release');
  const release = collectRelease();
  const counts = { php: 0, asset: 0, index: 0 };
  for (const f of release.values()) counts[f.kind]++;
  log(`${release.size} files: ${counts.asset} static/build files, ${counts.php} PHP files, index.html.`);

  const { root, stateDir, sameFs } = await resolveDirs(remote);
  const releaseLock = cfg.dryRun ? async () => {} : await takeLock(remote, stateDir);
  try {
    step('Checking the live files against the last deploy');
    const manifestPath = `${stateDir}/manifest.json`;
    const manifest = await readJson(remote, manifestPath);
    if (!manifest && !cfg.firstRun && !cfg.force) {
      throw new Stop('There is no saved manifest from an earlier GitHub deploy. Run once with "first run" ticked. Nothing was changed.');
    }
    const prevFiles = manifest?.files ?? {};
    const managed = new Set([...Object.keys(prevFiles), ...release.keys()]);
    const live = await remote.hashes(root, [...managed]);
    const blockers = [];

    if (manifest) {
      log(`Last GitHub deploy: ${manifest.deployedAt}, commit ${manifest.commit?.slice(0, 7)}.`);
      for (const [r, h] of Object.entries(prevFiles)) {
        const now = live.get(r);
        if (now === h) continue;
        const f = release.get(r);
        let hint = '';
        if (now && f?.source) hint = matchesGit(f.source, await remote.readFile(`${root}/${r}`)) ? ' (matches a version in git, e.g. a laptop deploy)' : ' (matches nothing in git: edited on the server?)';
        blockers.push(`${r} ${now ? 'changed' : 'is missing'} since the last deploy${hint}`);
      }
    } else {
      log('First GitHub deploy: checking that live source files match a version in git.');
    }

    // Live PHP content (also used to keep its line endings), and the git check for source files.
    for (const [r, f] of release) {
      const now = live.get(r);
      if (!now || now === f.hash) continue;
      if (f.kind === 'php' || (!manifest && f.source)) {
        const liveContent = await remote.readFile(`${root}/${r}`);
        if (f.kind === 'php') f.liveContent = liveContent;
        if (!manifest && f.source && !matchesGit(f.source, liveContent)) {
          blockers.push(`${r} on the server matches no version in git (edited on the server?)`);
        }
      }
    }

    if (blockers.length) {
      report.blockers = blockers;
      log(blockers.map((b) => `  - ${b}`).join('\n'));
      if (!cfg.force) throw new Stop(`Production changed unexpectedly (${blockers.length} file(s)). Nothing was changed. Rerun with "force" once that's understood; a backup is still taken first.`);
      warn(`Going ahead despite ${blockers.length} unexpected change(s), because "force" is on.`);
    }

    // Keep the live line endings of PHP files (a Windows laptop deploy may have left CRLF).
    for (const f of release.values()) {
      if (f.liveContent && f.liveContent.includes('\r\n') && !f.content.includes('\r')) {
        f.content = Buffer.from(f.content.toString('latin1').replace(/\n/g, '\r\n'), 'latin1');
        f.hash = sha256(f.content);
        f.crlf = true;
      }
    }

    const toUpload = [...release.keys()].filter((r) => live.get(r) !== release.get(r).hash);
    const toDelete = Object.keys(prevFiles).filter((r) => !release.has(r) && live.has(r) && !neverTouch(r));
    report.plan = { upload: toUpload, delete: toDelete, unchanged: release.size - toUpload.length };
    log(`Plan: upload ${toUpload.length} (${toUpload.filter((r) => !live.has(r)).length} new), delete ${toDelete.length} old build files, ${release.size - toUpload.length} unchanged.`);
    for (const r of toUpload) log(`  ↑ ${r}${live.has(r) ? '' : ' (new)'}${release.get(r).crlf ? ' (kept CRLF line endings)' : ''}`);
    for (const r of toDelete) log(`  ✕ ${r}`);

    const newManifest = {
      deployedAt: new Date().toISOString(), commit: cfg.commit, run: cfg.runUrl,
      files: Object.fromEntries([...release].map(([r, f]) => [r, f.hash])),
    };

    if (cfg.dryRun) {
      const before = smokeTest('dry run');
      report.result = 'dry-run';
      if (before) report.smoke = before;
      log('\nDry run: nothing on the server was changed.');
      return;
    }
    if (!toUpload.length && !toDelete.length) {
      const same = manifest && JSON.stringify(manifest.files) === JSON.stringify(newManifest.files);
      if (!same) await writeJsonAtomic(remote, manifestPath, newManifest);
      report.result = 'up-to-date';
      log(`\nThe live site already matches this build${same ? '' : '; manifest saved'}. Nothing else changed.`);
      return;
    }

    const smokeBefore = smokeTest('before deploy');
    const galleryBefore = await galleryCheck('before');
    if (galleryBefore) warn(`Before the deploy, ${galleryBefore}. That check is skipped afterwards.`);

    step('Backing up the live files');
    const stamp = utcStamp();
    const bdir = `${stateDir}/backups/${stamp}`;
    const backedUp = [...managed].filter((r) => live.has(r) && !neverTouch(r));
    await remote.exec(`mkdir -p ${sq(bdir)}/files && chmod 700 ${sq(bdir)}`);
    if (backedUp.length) {
      await remote.exec(`cd ${sq(root)} && xargs -0 -r cp -p --parents -t ${sq(`${bdir}/files`)} --`, { input: backedUp.join('\0') + '\0' });
    }
    const copied = await remote.hashes(`${bdir}/files`, backedUp);
    const badCopy = backedUp.filter((r) => copied.get(r) !== live.get(r));
    if (badCopy.length) throw new Stop(`The backup copy doesn't match the live files (${badCopy.join(', ')}). Nothing was deployed.`);
    const plan = {
      stamp, commit: cfg.commit, root,
      before: Object.fromEntries(backedUp.map((r) => [r, live.get(r)])),
      restore: [...toUpload.filter((r) => live.has(r)), ...toDelete],
      added: toUpload.filter((r) => !live.has(r)),
    };
    await writeJsonAtomic(remote, `${bdir}/plan.json`, plan);
    await writeJsonAtomic(remote, `${bdir}/manifest.before.json`, manifest ?? { files: {} });
    log(`Backed up ${backedUp.length} files to the private folder backups/${stamp} and verified them by checksum.`);
    const unmanagedBefore = await unmanagedSnapshot(remote, root, managed);

    const stageBase = sameFs ? `${stateDir}/staging-${stamp}` : null;
    const stagedPath = (r) => stageBase
      ? `${stageBase}/${r}`
      : `${root}/${path.posix.dirname(r)}/.deploy-tmp-${stamp}-${path.posix.basename(r)}`;
    const cleanStaging = async () => {
      if (stageBase) await remote.exec(`rm -rf ${sq(stageBase)}`, { allowFail: true });
      else await remote.exec('sh -s', { input: toUpload.map((r) => `rm -f -- ${sq(stagedPath(r))}`).join('\n') + '\n', allowFail: true });
    };
    try {
      step('Staging and checking the new files');
      const dirs = new Set(toUpload.map((r) => path.posix.dirname(stagedPath(r))));
      await remote.exec(`mkdir -p ${[...dirs].map(sq).join(' ')}`);
      for (const r of toUpload) await remote.writeFile(stagedPath(r), release.get(r).content);
      const stagedHashes = new Map();
      for (const r of toUpload) stagedHashes.set(r, (await remote.exec(`sha256sum -- ${sq(stagedPath(r))}`)).stdout.slice(0, 64));
      const badStage = toUpload.filter((r) => stagedHashes.get(r) !== release.get(r).hash);
      if (badStage.length) throw new Stop(`Staged files don't match the build (${badStage.join(', ')}). Nothing was deployed.`);
      log(`Staged ${toUpload.length} files ${stageBase ? 'outside the web root' : 'under temporary names'} and verified them by checksum.`);

      const stagedPhp = toUpload.filter((r) => release.get(r).kind === 'php').map(stagedPath);
      if (stagedPhp.length) {
        const lint = await remote.exec(
          `found=0; for p in $(command -v php) /usr/local/php8*/bin/php; do [ -x "$p" ] || continue; found=1; ` +
          `v=$("$p" -r 'echo PHP_VERSION;' 2>/dev/null); for f in "$@"; do out=$("$p" -l "$f" 2>&1) || { echo "FAIL $v $(basename "$f"): $out"; }; done; echo "checked $v"; done; ` +
          `[ $found = 1 ] || echo "no php"`.replace('"$@"', stagedPhp.map(sq).join(' ')));
        const fails = lint.stdout.split('\n').filter((l) => l.startsWith('FAIL'));
        const versions = [...new Set(lint.stdout.split('\n').filter((l) => l.startsWith('checked')).map((l) => l.slice(8)))];
        if (fails.length) throw new Stop(`PHP syntax check failed on the server:\n${fails.join('\n')}\nNothing was deployed.`);
        if (versions.length) log(`php -l passed on the server with PHP ${versions.join(', ')}.`);
        else warn('No PHP command-line found on the server; relying on the php -l check in GitHub Actions.');
      }

      step('Re-checking production right before the swap');
      const again = await remote.hashes(root, [...managed]);
      const moved = [...managed].filter((r) => (again.get(r) ?? null) !== (live.get(r) ?? null));
      if (moved.length) throw new Stop(`Production changed during the deploy (${moved.join(', ')}). Nothing was deployed.`);
    } catch (err) { await cleanStaging(); throw err; }

    // ---- point of no return: from here on, any failure rolls back.
    try {
      step('Moving the new files into place');
      const order = (k) => toUpload.filter((r) => release.get(r).kind === k);
      for (const group of [order('asset'), order('php'), order('index')]) {
        if (!group.length) continue;
        const lines = ['set -e'];
        for (const r of group) {
          const t = `${root}/${r}`, s = stagedPath(r);
          lines.push(`mkdir -p ${sq(path.posix.dirname(t))}`,
            `if [ -e ${sq(t)} ]; then chmod --reference=${sq(t)} ${sq(s)}; else chmod 644 ${sq(s)}; fi`,
            `mv -f ${sq(s)} ${sq(t)}`);
        }
        await remote.exec('sh -s', { input: lines.join('\n') + '\n' });
      }
      if (toDelete.length) {
        await remote.exec('sh -s', { input: ['set -e', ...toDelete.map((r) => `rm -f -- ${sq(`${root}/${r}`)}`)].join('\n') + '\n' });
      }
      log(`Moved ${toUpload.length} files into place (index.html last) and removed ${toDelete.length} old build files.`);

      step('Verifying the live site');
      const after = await remote.hashes(root, [...managed]);
      const wrong = [...release.keys()].filter((r) => after.get(r) !== release.get(r).hash);
      const lingering = toDelete.filter((r) => after.has(r));
      if (wrong.length || lingering.length) throw new Error(`Server checksums wrong after the swap: ${[...wrong, ...lingering].join(', ')}`);
      log('Every deployed file on the server matches the build by SHA-256.');

      const unmanagedAfter = await unmanagedSnapshot(remote, root, managed);
      const other = [...new Set([...unmanagedBefore.keys(), ...unmanagedAfter.keys()])]
        .filter((p) => unmanagedBefore.get(p) !== unmanagedAfter.get(p));
      if (other.length) warn(`Files the deploy doesn't manage changed while it ran (not by the deploy): ${other.join(', ')}`);
      else log('No other files on the server changed.');

      const httpsProblems = await verifyHttps(release, stamp);
      if (!galleryBefore) { const g = await galleryCheck(stamp); if (g) httpsProblems.push(g); }
      if (httpsProblems.length) throw new Error(`HTTPS check failed:\n  ${httpsProblems.join('\n  ')}`);
      log(`All ${release.size - counts.php + 1} static URLs match the build over HTTPS.`);

      const smokeAfter = smokeTest('after deploy');
      const smokeProblems = compareSmoke(smokeBefore, smokeAfter);
      if (smokeProblems.length) throw new Error(`Headless-browser check failed: ${smokeProblems.join('; ')}`);
      if (smokeAfter) report.smoke = smokeAfter;
    } catch (err) {
      report.failure = err.message;
      log(`\n${err.message}`);
      try {
        await rollback(remote, root, bdir, plan);
        await remote.exec(`mv ${sq(bdir)} ${sq(`${bdir}-failed`)}`, { allowFail: true });
        report.result = 'rolled-back';
      } catch (rbErr) {
        report.result = 'ROLLBACK-FAILED';
        report.rollbackError = rbErr.message;
        throw new Error(`${err.message}\nROLLBACK FAILED: ${rbErr.message}`);
      }
      throw new Error(`Deploy failed and was rolled back automatically: ${err.message}`);
    } finally {
      await cleanStaging();
    }

    step('Saving the new manifest');
    await writeJsonAtomic(remote, manifestPath, newManifest);
    await writeJsonAtomic(remote, `${bdir}/manifest.after.json`, newManifest);
    await remote.exec(`cd ${sq(`${stateDir}/backups`)} && ls -1d 2*Z 2>/dev/null | sort | head -n -${BACKUPS_TO_KEEP} | xargs -r rm -rf --`, { allowFail: true });
    report.result = 'deployed';
    report.backup = stamp;
    log(`\nDeployed commit ${cfg.commit.slice(0, 7)} to ${cfg.siteUrl}. Backup: backups/${stamp}.`);
  } finally {
    await releaseLock();
  }
}

// ---------------------------------------------------------------- manual rollback of the latest deploy

async function manualRollback(remote) {
  const { root, stateDir } = await resolveDirs(remote);
  const releaseLock = cfg.dryRun ? async () => {} : await takeLock(remote, stateDir);
  try {
    step('Finding the most recent deploy');
    const list = (await remote.exec(`cd ${sq(`${stateDir}/backups`)} && ls -1d 2*Z 2>/dev/null | sort -r`, { allowFail: true })).stdout.split('\n').filter(Boolean);
    let stamp = null;
    for (const s of list) if (await remote.exists(`${stateDir}/backups/${s}/manifest.after.json`)) { stamp = s; break; }
    if (!stamp) throw new Stop('No completed GitHub deploy with a backup was found. Nothing was changed.');
    const bdir = `${stateDir}/backups/${stamp}`;
    const plan = await readJson(remote, `${bdir}/plan.json`);
    const after = await readJson(remote, `${bdir}/manifest.after.json`);
    const current = await readJson(remote, `${stateDir}/manifest.json`);
    log(`Latest deploy: commit ${after.commit?.slice(0, 7)} at ${after.deployedAt} (backup ${stamp}).`);
    if (current?.deployedAt !== after.deployedAt && !cfg.force) {
      throw new Stop('The saved manifest is not from that deploy, so the site has moved on since. Nothing was changed.');
    }
    const touched = [...plan.restore, ...plan.added];
    const live = await remote.hashes(root, touched);
    const drift = touched.filter((r) => (after.files[r] ?? null) !== (live.get(r) ?? null));
    if (drift.length && !cfg.force) {
      throw new Stop(`These files changed since that deploy: ${drift.join(', ')}. Nothing was changed. Rerun with "force" to roll back anyway.`);
    }
    log(`Would restore ${plan.restore.length} files and remove ${plan.added.length} files added by that deploy.`);
    if (cfg.dryRun) { report.result = 'dry-run'; return; }
    await rollback(remote, root, bdir, plan);
    const before = await readJson(remote, `${bdir}/manifest.before.json`);
    if (before && Object.keys(before.files ?? {}).length) await writeJsonAtomic(remote, `${stateDir}/manifest.json`, before);
    else await remote.exec(`rm -f ${sq(`${stateDir}/manifest.json`)}`);
    await remote.exec(`mv ${sq(bdir)} ${sq(`${bdir}-rolledback`)}`);
    report.result = 'rolled-back';
    log(`\nRolled the site back to how it was before commit ${after.commit?.slice(0, 7)} was deployed.`);
  } finally {
    await releaseLock();
  }
}

// ---------------------------------------------------------------- main

async function main() {
  if (!['deploy', 'rollback'].includes(cfg.action)) throw new Stop(`Unknown action "${cfg.action}".`);
  const missing = [['SUNDIAL_SSH_HOST', cfg.host], ['SUNDIAL_SSH_USER', cfg.username], ['SUNDIAL_SSH_KEY or SUNDIAL_SSH_PASSWORD', cfg.privateKey || cfg.password]]
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Stop(`Missing GitHub secrets: ${missing.join(', ')}. See docs/GITHUB_DEPLOY.md.`);
  log(`${cfg.action === 'rollback' ? 'Rollback' : 'Deploy'} of commit ${cfg.commit.slice(0, 7)}${cfg.dryRun ? ' (dry run)' : ''}${cfg.firstRun ? ' (first run)' : ''}${cfg.force ? ' (force)' : ''}`);

  const remote = new Remote();
  try {
    step('Connecting over SSH');
    await remote.connect();
    report.hostFingerprint = remote.hostFingerprint;
    if (cfg.fingerprints.length) log(`Connected; host key matches the pinned fingerprint.`);
    else {
      warn(`Host key not pinned. If this is your DreamHost server, save ${remote.hostFingerprint} as the secret SUNDIAL_SSH_HOST_FINGERPRINT.`);
      if (!cfg.firstRun && !cfg.dryRun && !cfg.force) {
        throw new Stop('Refusing to change the server without a pinned host key (except on a first run or dry run). Nothing was changed.');
      }
    }
    if (cfg.action === 'rollback') await manualRollback(remote);
    else await deploy(remote);
  } finally {
    remote.end();
  }
}

main()
  .then(() => { writeReport(); process.exit(0); })
  .catch((err) => {
    report.result ??= err instanceof Stop ? 'stopped' : 'failed';
    report.error = err.message;
    console.log(`::error::${err.message.split('\n')[0]}`);
    console.error(`\n${err.message}`);
    writeReport();
    process.exit(1);
  });

function writeReport() {
  try { fs.writeFileSync(cfg.reportPath, JSON.stringify(report, null, 2)); } catch { /* ignore */ }
  const summary = env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const lines = [`### Sundial ${cfg.action}: ${report.result}`, '', `Commit \`${cfg.commit.slice(0, 7)}\``];
    if (report.plan) lines.push(`Uploaded ${report.plan.upload.length}, deleted ${report.plan.delete.length}, unchanged ${report.plan.unchanged}.`);
    if (report.backup) lines.push(`Backup: \`backups/${report.backup}\``);
    if (report.blockers) lines.push('', 'Unexpected changes:', ...report.blockers.map((b) => `- ${b}`));
    if (report.error) lines.push('', `**${report.error.split('\n')[0]}**`);
    try { fs.appendFileSync(summary, lines.join('\n') + '\n'); } catch { /* ignore */ }
  }
  console.log(`\nDEPLOY RESULT: ${report.result}`);
}
