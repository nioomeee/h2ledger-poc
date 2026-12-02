#!/usr/bin/env node
/*
 * Cross-platform reproduction driver.
 *
 * Runs the old-defect regression, circuit compile, development setup, tests,
 * measurements, fiat conversion, and probing simulation in order. Each step's
 * output is appended to logs/reproduce.log.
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

function run(label, npmArgs) {
  log('');
  log(`=== ${label} ===`);
  log(`$ ${NPM} ${npmArgs.join(' ')}`);
  const result = spawnSync(NPM, npmArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0' },
    // Windows resolves npm through npm.cmd; spawning that file directly can
    // fail with EINVAL, so use the shell there.
    shell: process.platform === 'win32',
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
  run('development-only Groth16 setup', ['run', 'setup']);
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

  log('');
  log('REPRODUCTION COMPLETE');
  log(`log=${LOG}`);
}

main();
