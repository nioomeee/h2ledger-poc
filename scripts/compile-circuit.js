#!/usr/bin/env node
/*
 * Compiles the v1 circuit with the pinned Circom binary and records the R1CS
 * statistics. Output goes to build/circuit (ignored by git).
 */
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build', 'circuit');
const LOG = path.join(ROOT, 'logs', 'circuit-compile.log');
const R1CS_LOG = path.join(ROOT, 'logs', 'r1cs-info.log');
const CIRCOM = path.join(ROOT, 'tools', 'bin', process.platform === 'win32' ? 'circom.exe' : 'circom');
const SNARKJS = path.join(ROOT, 'node_modules', 'snarkjs', 'build', 'cli.cjs');

fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.writeFileSync(LOG, '');

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

function log(line = '') {
  process.stdout.write(line + '\n');
  fs.appendFileSync(LOG, stripAnsi(line) + '\n');
}

function run(command, args, { allowFailure = false } = {}) {
  log(`$ ${command} ${args.join(' ')}`);
  const r = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.stdout) log(r.stdout.trimEnd());
  if (r.stderr) log(r.stderr.trimEnd());
  if (r.status !== 0 && !allowFailure) {
    log(`EXIT ${r.status}`);
    process.exit(r.status || 1);
  }
  return r;
}

function main() {
  if (!fs.existsSync(CIRCOM)) {
    console.error(`circom not found at ${CIRCOM}. Run: node scripts/install-circom.js`);
    process.exit(1);
  }

  log(`H2Ledger circuit compile`);
  log(`timestamp=${new Date().toISOString()}`);
  log(`circom=${CIRCOM}`);
  log(`circuit=circuits/ThresholdProof.circom`);
  log('');

  run(CIRCOM, [
    'circuits/ThresholdProof.circom',
    '--r1cs',
    '--wasm',
    '--sym',
    '--inspect',
    '-l', 'node_modules',
    '-o', BUILD,
  ]);

  const info = run(process.execPath, [SNARKJS, 'r1cs', 'info', path.join(BUILD, 'ThresholdProof.r1cs')]);
  fs.writeFileSync(R1CS_LOG, stripAnsi(`${info.stdout || ''}${info.stderr || ''}`));
  log('');
  log(`r1cs_info_log=${R1CS_LOG}`);
}

main();
