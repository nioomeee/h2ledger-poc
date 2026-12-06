#!/usr/bin/env node
/*
 * Reproduces the three old-circuit defects recorded in the mission brief.
 * Every command and its output is written to build/old/old-defects.log, which is
 * not tracked. Run `npm run test:old:publish` to refresh the tracked copy at
 * logs/old-defects.log explicitly.
 *
 * This script intentionally compiles the OLD committed circuit
 * (circuits/credit_proof.circom). It is a regression fixture, not the v1 circuit.
 */
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build', 'old');
const LOG = path.join(BUILD, 'old-defects.log');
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

function run(args, { allowFailure = false } = {}) {
  log(`$ ${args.join(' ')}`);
  const r = spawnSync(process.execPath, [SNARKJS, ...args], {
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

function runCircom(args) {
  log(`$ ${CIRCOM} ${args.join(' ')}`);
  const r = spawnSync(CIRCOM, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.stdout) log(r.stdout.trimEnd());
  if (r.stderr) log(r.stderr.trimEnd());
  if (r.status !== 0) {
    log(`EXIT ${r.status}`);
    process.exit(r.status || 1);
  }
  return r;
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function caseName(name) {
  return path.join(BUILD, name);
}

function proveAndVerify(name, actual, threshold) {
  const input = caseName(`${name}.input.json`);
  const wtns = caseName(`${name}.wtns`);
  const proof = caseName(`${name}.proof.json`);
  const pub = caseName(`${name}.public.json`);
  writeJson(input, { actualAmount: actual.toString(), threshold: threshold.toString() });

  log('');
  log(`=== CASE ${name}: actualAmount=${actual} threshold=${threshold} ===`);
  run(['wtns', 'calculate', path.join(BUILD, 'credit_proof_js', 'credit_proof.wasm'), input, wtns]);
  run(['groth16', 'prove', path.join(BUILD, 'credit_proof_0001.zkey'), wtns, proof, pub]);

  const publicSignals = JSON.parse(fs.readFileSync(pub, 'utf8'));
  log(`PUBLIC_SIGNALS ${JSON.stringify(publicSignals)}`);

  const verify = run(['groth16', 'verify', path.join(BUILD, 'verification_key.json'), pub, proof], {
    allowFailure: true,
  });
  const verified = verify.status === 0 && /OK/.test(verify.stdout || '');
  log(`VERIFIED=${verified}`);

  // Export the witness so the output signal can be read directly.
  const wtnsJson = caseName(`${name}.witness.json`);
  run(['wtns', 'export', 'json', wtns, wtnsJson]);
  const witness = JSON.parse(fs.readFileSync(wtnsJson, 'utf8'));
  log(`WITNESS_LENGTH=${witness.length}`);
  log(`WITNESS_HEAD=${JSON.stringify(witness.slice(0, 4))}`);

  return { name, actual: actual.toString(), threshold: threshold.toString(), publicSignals, verified };
}

function main() {
  log(`H2Ledger OLD-CIRCUIT DEFECT REPRODUCTION`);
  log(`timestamp=${new Date().toISOString()}`);
  log(`node=${process.version}`);
  log(`platform=${process.platform} ${process.arch}`);
  log('');

  // 1. Compile the committed old circuit.
  runCircom([
    'circuits/credit_proof.circom',
    '--r1cs', '--wasm', '--sym',
    '-l', 'node_modules',
    '-o', BUILD,
  ]);

  // 2. Development-only ptau. This is NOT a production ceremony.
  const ptau0 = path.join(BUILD, 'pot12_0000.ptau');
  const ptau1 = path.join(BUILD, 'pot12_0001.ptau');
  const ptauFinal = path.join(BUILD, 'pot12_final.ptau');
  if (!fs.existsSync(ptauFinal)) {
    run(['powersoftau', 'new', 'bn128', '12', ptau0]);
    run(['powersoftau', 'contribute', ptau0, ptau1, '--name=old-regression', '-e=h2ledger old regression entropy']);
    run(['powersoftau', 'prepare', 'phase2', ptau1, ptauFinal]);
  }

  // 3. Groth16 setup for the old circuit.
  const zkey0 = path.join(BUILD, 'credit_proof_0000.zkey');
  const zkey1 = path.join(BUILD, 'credit_proof_0001.zkey');
  if (!fs.existsSync(zkey1)) {
    run(['groth16', 'setup', path.join(BUILD, 'credit_proof.r1cs'), ptauFinal, zkey0]);
    run(['zkey', 'contribute', zkey0, zkey1, '--name=old-regression', '-e=h2ledger old zkey entropy']);
  }
  run(['zkey', 'export', 'verificationkey', zkey1, path.join(BUILD, 'verification_key.json')]);
  run(['r1cs', 'info', path.join(BUILD, 'credit_proof.r1cs')]);

  const p = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
  const cases = [];
  cases.push(proveAndVerify('false_statement', 5n, 10n));
  cases.push(proveAndVerify('threshold_p_minus_1', 5n, p - 1n));
  cases.push(proveAndVerify('actual_2_pow_64', 2n ** 64n, 10n));

  log('');
  log('SUMMARY');
  log(JSON.stringify(cases, null, 2));

  const falseCase = cases[0];
  const pMinus1 = cases[1];
  const rangeCase = cases[2];

  log('');
  log('DEFECT_1_UNCONSTRAINED_OUTPUT=' + (falseCase.verified && falseCase.publicSignals[0] === '0' ? 'REPRODUCED' : 'NOT_REPRODUCED'));
  log('DEFECT_2_NO_RANGE_CHECK=' + (pMinus1.verified && pMinus1.publicSignals[0] === '1' ? 'REPRODUCED' : 'NOT_REPRODUCED'));
  log('DEFECT_2B_ACTUAL_2_POW_64=' + (rangeCase.verified && rangeCase.publicSignals[0] === '1' ? 'REPRODUCED' : 'NOT_REPRODUCED'));

  fs.writeFileSync(path.join(BUILD, 'old-defect-summary.json'), JSON.stringify(cases, null, 2) + '\n');
  log(`log=${LOG}`);
}

main();
