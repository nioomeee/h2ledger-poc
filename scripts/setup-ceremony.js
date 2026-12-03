#!/usr/bin/env node
/*
 * DEVELOPMENT-ONLY Groth16 setup.
 *
 * This is not a production ceremony. It produces key material for tests and
 * paper artifacts only and provides NO protection against a setup compromise.
 *
 * IMPORTANT - a run is NOT reproducible. snarkjs seeds every `contribute`
 * step with 64 CSPRNG bytes before it mixes in the -e= strings below
 * (node_modules/snarkjs/src/misc.js, getRandomRng), so each run yields a
 * different key, a different verification_key.json and a different
 * Verifier.sol. The committed key under keys/ is therefore the single source
 * of truth, and it is what the test suite and the measurements use.
 *
 * Nothing tracked is modified by default: outputs go to build/ceremony/. Pass
 * --write-repo to replace the committed key material. Doing so invalidates
 * every recorded gas figure, so re-run `npm run measure` afterwards and commit
 * keys/, contracts/Verifier.sol and the measurement logs together.
 *
 * The script performs:
 *   - powersoftau new bn128 12
 *   - three scripted ptau contributions
 *   - phase 2 preparation and verification
 *   - Groth16 setup
 *   - three scripted zkey contributions
 *   - zkey verification against the r1cs and ptau
 *   - verification key export and Solidity verifier export
 *   - SHA-256 hashes of every artifact
 *
 * Usage:
 *   node scripts/setup-ceremony.js              # build only (safe)
 *   node scripts/setup-ceremony.js --force      # rebuild ptau/zkey first
 *   node scripts/setup-ceremony.js --write-repo # replace keys/ and Verifier.sol
 */
'use strict';

const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build', 'ceremony');
const CIRCUIT_BUILD = path.join(ROOT, 'build', 'circuit');
const OUT = path.join(BUILD, 'out');
const KEYS = path.join(ROOT, 'keys');
const CONTRACTS = path.join(ROOT, 'contracts');
const LOG = path.join(ROOT, 'logs', 'ceremony.log');
const SNARKJS = path.join(ROOT, 'node_modules', 'snarkjs', 'build', 'cli.cjs');
const FORCE = process.argv.includes('--force');
const WRITE_REPO = process.argv.includes('--write-repo');

fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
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

function rel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

// Where each artifact lives once it has been written to the repository.
const REPO_PATH = {
  r1cs: 'keys/ThresholdProof.r1cs',
  wasm: 'keys/ThresholdProof.wasm',
  ptau: 'build/ceremony/pot12_final.ptau',
  zkey: 'keys/ThresholdProof.zkey',
  verificationKey: 'keys/verification_key.json',
  verifier: 'contracts/Verifier.sol',
};

function main() {
  log(`H2Ledger DEVELOPMENT-ONLY setup (write_repo=${WRITE_REPO})`);
  log(`timestamp=${new Date().toISOString()}`);
  log('warning=NOT reproducible: snarkjs mixes CSPRNG bytes into every contribution');
  log('warning=development-only key; provides no security against a setup compromise');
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

  const vkeyOut = path.join(OUT, 'verification_key.json');
  const verifierOut = path.join(OUT, 'Verifier.sol');
  run(['zkey', 'export', 'verificationkey', zkeyFinal, vkeyOut]);
  run(['zkey', 'export', 'solidityverifier', zkeyFinal, verifierOut]);

  const built = {
    r1cs: path.join(CIRCUIT_BUILD, 'ThresholdProof.r1cs'),
    wasm: path.join(CIRCUIT_BUILD, 'ThresholdProof_js', 'ThresholdProof.wasm'),
    ptau: ptauFinal,
    zkey: zkeyFinal,
    verificationKey: vkeyOut,
    verifier: verifierOut,
  };

  const circuitSource = path.join(ROOT, 'circuits', 'ThresholdProof.circom');
  const record = {
    ceremony:
      'DEVELOPMENT-ONLY; not production-grade; not reproducible (snarkjs mixes CSPRNG into every contribution)',
    warning:
      'The -e= strings are public, but snarkjs also mixes 64 CSPRNG bytes into every contribution, so this run cannot be reconstructed. The committed key under keys/ is the single source of truth. This setup provides no security against a setup compromise.',
    status: WRITE_REPO ? 'written-to-repo' : 'candidate-not-written',
    timestamp: new Date().toISOString(),
    circom: '2.2.3',
    snarkjs: JSON.parse(
      fs.readFileSync(path.join(ROOT, 'node_modules', 'snarkjs', 'package.json'), 'utf8'),
    ).version,
    curve: 'bn128',
    ptauPower: 12,
    ptauSource: 'snarkjs powersoftau new bn128 12 (locally generated)',
    contributors: [
      'dev-ptau-1',
      'dev-ptau-2',
      'dev-ptau-3',
      'dev-zkey-1',
      'dev-zkey-2',
      'dev-zkey-3',
    ],
    committedKey:
      'keys/ThresholdProof.r1cs, keys/ThresholdProof.wasm and keys/ThresholdProof.zkey are committed so a fresh clone can run `npm ci && npm test`. The ptau stays in build/ and is only needed to regenerate the key.',
    circuitSource: {
      path: rel(circuitSource),
      sha256: sha256(circuitSource),
      bytes: fs.statSync(circuitSource).size,
    },
    artifacts: {},
  };

  for (const [name, file] of Object.entries(built)) {
    record.artifacts[name] = {
      path: REPO_PATH[name],
      sha256: sha256(file),
      bytes: fs.statSync(file).size,
    };
  }

  const committedVkey = path.join(KEYS, 'verification_key.json');
  const matchesCommitted =
    fs.existsSync(committedVkey) && sha256(committedVkey) === record.artifacts.verificationKey.sha256;

  if (WRITE_REPO) {
    fs.copyFileSync(built.r1cs, path.join(KEYS, 'ThresholdProof.r1cs'));
    fs.copyFileSync(built.wasm, path.join(KEYS, 'ThresholdProof.wasm'));
    fs.copyFileSync(built.zkey, path.join(KEYS, 'ThresholdProof.zkey'));
    fs.copyFileSync(vkeyOut, committedVkey);
    fs.copyFileSync(verifierOut, path.join(CONTRACTS, 'Verifier.sol'));
    fs.writeFileSync(path.join(KEYS, 'ceremony.json'), JSON.stringify(record, null, 2) + '\n');
  } else {
    fs.writeFileSync(
      path.join(BUILD, 'ceremony.candidate.json'),
      JSON.stringify(record, null, 2) + '\n',
    );
  }

  log('');
  log(`ARTIFACT HASHES (${record.status})`);
  for (const [name, info] of Object.entries(record.artifacts)) {
    log(`${name}: sha256=${info.sha256} bytes=${info.bytes} -> ${info.path}`);
  }
  log(`circuitSource: sha256=${record.circuitSource.sha256} bytes=${record.circuitSource.bytes} -> ${record.circuitSource.path}`);
  log(`committed_key_match=${matchesCommitted ? 'yes' : 'no'}`);

  if (WRITE_REPO) {
    log('wrote=keys/ThresholdProof.r1cs keys/ThresholdProof.wasm keys/ThresholdProof.zkey keys/verification_key.json keys/ceremony.json contracts/Verifier.sol');
    log('next=run `npm run measure` and commit keys/, contracts/Verifier.sol and the measurement logs together');
  } else {
    log(`candidate=${rel(path.join(BUILD, 'ceremony.candidate.json'))}`);
    log('wrote=nothing tracked (pass --write-repo to replace keys/ and contracts/Verifier.sol)');
    log(
      `note=${
        matchesCommitted
          ? 'this run reproduced the committed key'
          : 'this run produced a DIFFERENT key than the committed one, which is expected'
      }`,
    );
  }
  log(`log=${rel(LOG)}`);
}

main();
