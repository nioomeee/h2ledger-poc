#!/usr/bin/env node
/*
 * DEVELOPMENT-ONLY Groth16 setup.
 *
 * This is not a production ceremony. The contribution entropy strings below are
 * public, fixed, and chosen for reproducibility. Anyone who reads this file can
 * reconstruct every contribution. The resulting key provides NO protection
 * against a setup compromise. Its only purpose is to produce a deterministic
 * test/reference artifact for this repository.
 *
 * The script performs:
 *   - powersoftau new bn128 12
 *   - three scripted ptau contributions
 *   - phase 2 preparation and verification
 *   - Groth16 setup
 *   - three scripted zkey contributions
 *   - zkey verification against the r1cs and ptau
 *   - verification key export
 *   - Solidity verifier export
 *   - SHA-256 hashes of every artifact
 */
'use strict';

const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build', 'ceremony');
const CIRCUIT_BUILD = path.join(ROOT, 'build', 'circuit');
const KEYS = path.join(ROOT, 'keys');
const CONTRACTS = path.join(ROOT, 'contracts');
const LOG = path.join(ROOT, 'logs', 'ceremony.log');
const SNARKJS = path.join(ROOT, 'node_modules', 'snarkjs', 'build', 'cli.cjs');
const FORCE = process.argv.includes('--force');

fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(KEYS, { recursive: true });
fs.mkdirSync(CONTRACTS, { recursive: true });
fs.mkdirSync(path.dirname(LOG), { recursive: true });
if (FORCE && fs.existsSync(LOG)) fs.writeFileSync(LOG, '');
else if (!fs.existsSync(LOG)) fs.writeFileSync(LOG, '');

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

function log(line = '') {
  process.stdout.write(line + '\n');
  fs.appendFileSync(LOG, stripAnsi(line) + '\n');
}

function run(args, { allowFailure = false } = {}) {
  log(`$ snarkjs ${args.join(' ')}`);
  const r = spawnSync(process.execPath, [SNARKJS, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  });
  if (r.stdout) log(r.stdout.trimEnd());
  if (r.stderr) log(r.stderr.trimEnd());
  if (r.status !== 0 && !allowFailure) {
    log(`EXIT ${r.status}`);
    process.exit(r.status || 1);
  }
  return r;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main() {
  log(`H2Ledger DEVELOPMENT-ONLY setup`);
  log(`timestamp=${new Date().toISOString()}`);
  log(`warning=public fixed entropy; this is not a secure ceremony`);
  log('');

  const r1cs = path.join(CIRCUIT_BUILD, 'ThresholdProof.r1cs');
  if (!fs.existsSync(r1cs)) {
    log(`missing ${r1cs}; run: node scripts/compile-circuit.js`);
    process.exit(1);
  }

  const ptauFinal = path.join(BUILD, 'pot12_final.ptau');
  const zkeyFinal = path.join(BUILD, 'ThresholdProof_0003.zkey');

  if (FORCE || !fs.existsSync(ptauFinal)) {
    const ptau0 = path.join(BUILD, 'pot12_0000.ptau');
    const ptau1 = path.join(BUILD, 'pot12_0001.ptau');
    const ptau2 = path.join(BUILD, 'pot12_0002.ptau');
    const ptau3 = path.join(BUILD, 'pot12_0003.ptau');
    run(['powersoftau', 'new', 'bn128', '12', ptau0]);
    run(['powersoftau', 'contribute', ptau0, ptau1, '--name=dev-ptau-1', '-e=h2ledger dev ptau contribution 1']);
    run(['powersoftau', 'contribute', ptau1, ptau2, '--name=dev-ptau-2', '-e=h2ledger dev ptau contribution 2']);
    run(['powersoftau', 'contribute', ptau2, ptau3, '--name=dev-ptau-3', '-e=h2ledger dev ptau contribution 3']);
    run(['powersoftau', 'prepare', 'phase2', ptau3, ptauFinal]);
    run(['powersoftau', 'verify', ptauFinal]);
  } else {
    log(`reusing ${ptauFinal}`);
  }

  if (FORCE || !fs.existsSync(zkeyFinal)) {
    const zkey0 = path.join(BUILD, 'ThresholdProof_0000.zkey');
    const zkey1 = path.join(BUILD, 'ThresholdProof_0001.zkey');
    const zkey2 = path.join(BUILD, 'ThresholdProof_0002.zkey');
    run(['groth16', 'setup', r1cs, ptauFinal, zkey0]);
    run(['zkey', 'contribute', zkey0, zkey1, '--name=dev-zkey-1', '-e=h2ledger dev zkey contribution 1']);
    run(['zkey', 'contribute', zkey1, zkey2, '--name=dev-zkey-2', '-e=h2ledger dev zkey contribution 2']);
    run(['zkey', 'contribute', zkey2, zkeyFinal, '--name=dev-zkey-3', '-e=h2ledger dev zkey contribution 3']);
    run(['zkey', 'verify', r1cs, ptauFinal, zkeyFinal]);
  } else {
    log(`reusing ${zkeyFinal}`);
  }

  const vkeyPath = path.join(KEYS, 'verification_key.json');
  const verifierPath = path.join(CONTRACTS, 'Verifier.sol');
  run(['zkey', 'export', 'verificationkey', zkeyFinal, vkeyPath]);
  run(['zkey', 'export', 'solidityverifier', zkeyFinal, verifierPath]);

  const artifacts = {
    r1cs: path.join(CIRCUIT_BUILD, 'ThresholdProof.r1cs'),
    wasm: path.join(CIRCUIT_BUILD, 'ThresholdProof_js', 'ThresholdProof.wasm'),
    ptau: ptauFinal,
    zkey: zkeyFinal,
    verificationKey: vkeyPath,
    verifier: verifierPath,
  };

  const record = {
    ceremony: 'DEVELOPMENT-ONLY; public fixed entropy; not production-grade',
    warning: 'The contribution entropy is public. This setup provides no security against a setup compromise.',
    timestamp: new Date().toISOString(),
    circom: '2.2.3',
    snarkjs: JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'snarkjs', 'package.json'), 'utf8')).version,
    curve: 'bn128',
    ptauPower: 12,
    ptauSource: 'snarkjs powersoftau new bn128 12 (locally generated)',
    contributors: ['dev-ptau-1', 'dev-ptau-2', 'dev-ptau-3', 'dev-zkey-1', 'dev-zkey-2', 'dev-zkey-3'],
    artifacts: {},
  };
  for (const [name, file] of Object.entries(artifacts)) {
    record.artifacts[name] = {
      path: path.relative(ROOT, file).replace(/\\/g, '/'),
      sha256: sha256(file),
      bytes: fs.statSync(file).size,
    };
  }
  fs.writeFileSync(path.join(KEYS, 'ceremony.json'), JSON.stringify(record, null, 2) + '\n');

  log('');
  log('ARTIFACT HASHES');
  for (const [name, info] of Object.entries(record.artifacts)) {
    log(`${name}: sha256=${info.sha256} bytes=${info.bytes}`);
  }
  log(`ceremony_record=${path.join(KEYS, 'ceremony.json')}`);
  log(`log=${LOG}`);
}

main();
