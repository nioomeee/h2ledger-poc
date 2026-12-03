#!/usr/bin/env node
/*
 * Cross-platform reproduction driver.
 *
 * Runs the old-defect regression, circuit compile, tests, measurements, fiat
 * conversion, and probing simulation in order, then asserts that the run left
 * no tracked file outside logs/ modified. Each step's output is appended to
 * logs/reproduce.log.
 *
 * It deliberately does NOT run the development ceremony: that would rewrite
 * keys/ and contracts/Verifier.sol with a different key on every run (F2).
 * Use `npm run setup -- --write-repo` only when you intend to re-key.
 *
 * Usage:
 *   node scripts/reproduce.js
 *   node scripts/reproduce.js --fresh       # npm ci first
 *   node scripts/reproduce.js --skip-old    # skip the old-circuit regression
 *   node scripts/reproduce.js --skip-measure
 *   node scripts/reproduce.js --skip-probing
 */
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LOG = path.join(ROOT, 'logs', 'reproduce.log');
const NPM = 'npm';
const args = new Set(process.argv.slice(2));

fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.writeFileSync(LOG, '');

function log(line = '') {
  fs.appendFileSync(LOG, line + '\n');
  process.stdout.write(line + '\n');
}

/*
 * F8: never spawn npm through a shell.
 *
 * `spawnSync('npm', args, { shell: true })` is what emitted Node's DEP0190
 * deprecation warning: with shell:true the arguments are concatenated rather
 * than escaped. The shell was there because on Windows `npm` resolves to
 * npm.cmd, which Node refuses to exec directly (CVE-2024-27980).
 *
 * Running npm's own CLI file under node removes the need for a shell entirely:
 * no string concatenation, no .cmd indirection, and the arguments stay a real
 * argv array. If the CLI file cannot be located we fall back to the old
 * behaviour rather than fail - but we say so out loud instead of hiding it.
 */
function resolveNpmCli() {
  const fromEnv = process.env.npm_execpath;
  if (fromEnv && fromEnv.toLowerCase().endsWith('.js') && fs.existsSync(fromEnv)) {
    return fromEnv;
  }
  const candidates = [
    // Windows and tarball layouts: <prefix>/node_modules/npm/bin/npm-cli.js
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    // POSIX prefix layouts: <prefix>/bin/node -> <prefix>/lib/node_modules/...
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

const NPM_CLI = resolveNpmCli();

function run(label, npmArgs) {
  log('');
  log(`=== ${label} ===`);
  log(`$ ${NPM} ${npmArgs.join(' ')}`);

  const useShell = !NPM_CLI && process.platform === 'win32';
  const spawnFile = NPM_CLI ? process.execPath : NPM;
  const spawnArgs = NPM_CLI ? [NPM_CLI, ...npmArgs] : npmArgs;
  if (useShell) {
    log('warning=npm CLI file not found; falling back to shell:true, which triggers DEP0190');
  }

  const result = spawnSync(spawnFile, spawnArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0' },
    ...(useShell ? { shell: true } : {}),
  });
  if (result.stdout) {
    fs.appendFileSync(LOG, result.stdout);
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    fs.appendFileSync(LOG, result.stderr);
    process.stderr.write(result.stderr);
  }
  if (result.error) {
    log(`ERROR ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    log(`FAILED exit=${result.status}`);
    process.exit(result.status || 1);
  }
  log(`OK ${label}`);
}

function main() {
  log('H2Ledger reproduction');
  log(`timestamp=${new Date().toISOString()}`);
  log(`node=${process.version}`);
  log(`platform=${process.platform} ${process.arch}`);
  log(`cwd=${ROOT}`);
  log(`npm_cli=${NPM_CLI ?? 'not found (shell fallback on win32)'}`);

  if (args.has('--fresh')) {
    run('install dependencies', ['ci']);
  } else {
    log('skipping npm ci (use --fresh to run it)');
  }

  run('environment record', ['run', 'env']);
  run('install pinned Circom', ['run', 'install:circom']);

  if (!args.has('--skip-old')) {
    run('old-defect regression', ['run', 'test:old']);
  } else {
    log('skipping old-defect regression (--skip-old)');
  }

  run('compile v1 circuit', ['run', 'compile:circuit']);
  run('test suite', ['run', 'test']);

  if (!args.has('--skip-measure')) {
    run('measure gas and timing', ['run', 'measure']);
    run('fiat illustration', ['run', 'fiat']);
  } else {
    log('skipping measurements (--skip-measure)');
  }

  if (!args.has('--skip-probing')) {
    run('cost-of-probing simulation', ['run', 'simulate:probing']);
  } else {
    log('skipping probing simulation (--skip-probing)');
  }

  // F2: prove the run touched nothing outside logs/.
  run('clean-tree check', ['run', 'check:clean']);

  log('');
  log('REPRODUCTION COMPLETE');
  log(`log=${LOG}`);
}

main();
