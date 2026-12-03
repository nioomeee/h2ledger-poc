'use strict';

/*
 * F1: the repository must be self-contained.
 *
 * A fresh clone has no `build/` directory: the proving key, the r1cs and the
 * wasm the suite needs are committed under `keys/`. This file pins that
 * contract so it cannot rot again:
 *
 *   1. every artifact the suite reads is present in the working tree;
 *   2. keys/ceremony.json records the sha256 of each committed artifact and
 *      points at the committed path;
 *   3. the circuit source hash recorded when the key was generated still
 *      matches circuits/ThresholdProof.circom, so editing the circuit without
 *      re-keying fails loudly instead of silently testing the old circuit;
 *   4. if a local build/circuit exists (npm run compile:circuit), it is
 *      byte-identical to the committed r1cs - circom output is deterministic,
 *      which I verified with two consecutive compiles;
 *   5. contracts/Verifier.sol carries exactly the committed verification key;
 *   6. a proof generated from the committed wasm + zkey verifies against the
 *      committed verification key, with no build/ directory involved.
 */

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const snarkjs = require('snarkjs');

const ROOT = path.resolve(__dirname, '..', '..');
const KEYS = path.join(ROOT, 'keys');
const CEREMONY = path.join(KEYS, 'ceremony.json');
const CIRCUIT = path.join(ROOT, 'circuits', 'ThresholdProof.circom');
const VERIFIER = path.join(ROOT, 'contracts', 'Verifier.sol');
const BUILT_R1CS = path.join(ROOT, 'build', 'circuit', 'ThresholdProof.r1cs');

// ceremony.json artifact name -> committed file
const COMMITTED = {
  r1cs: path.join(KEYS, 'ThresholdProof.r1cs'),
  wasm: path.join(KEYS, 'ThresholdProof.wasm'),
  zkey: path.join(KEYS, 'ThresholdProof.zkey'),
  verificationKey: path.join(KEYS, 'verification_key.json'),
  verifier: VERIFIER,
};

const P = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const MAX64 = 2n ** 64n - 1n;

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function rel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function readCeremony() {
  assert.ok(fs.existsSync(CEREMONY), `missing ${rel(CEREMONY)}`);
  return JSON.parse(fs.readFileSync(CEREMONY, 'utf8'));
}

function readVkey() {
  return JSON.parse(fs.readFileSync(COMMITTED.verificationKey, 'utf8'));
}

// snarkjs exports G2 coordinates to Solidity with each Fp2 pair reversed:
//   Solidity betax1/betax2 == vk_beta_2[0][1] / vk_beta_2[0][0]
function solidityExpected(vkey) {
  const g2 = (point) => ({
    x1: point[0][1],
    x2: point[0][0],
    y1: point[1][1],
    y2: point[1][0],
  });
  const beta = g2(vkey.vk_beta_2);
  const gamma = g2(vkey.vk_gamma_2);
  const delta = g2(vkey.vk_delta_2);
  const expected = {
    alphax: vkey.vk_alpha_1[0],
    alphay: vkey.vk_alpha_1[1],
    betax1: beta.x1,
    betax2: beta.x2,
    betay1: beta.y1,
    betay2: beta.y2,
    gammax1: gamma.x1,
    gammax2: gamma.x2,
    gammay1: gamma.y1,
    gammay2: gamma.y2,
    deltax1: delta.x1,
    deltax2: delta.x2,
    deltay1: delta.y1,
    deltay2: delta.y2,
  };
  vkey.IC.forEach((point, index) => {
    expected[`IC${index}x`] = point[0];
    expected[`IC${index}y`] = point[1];
  });
  return expected;
}

function parseVerifierConstants(source) {
  const found = {};
  const pattern = /uint256\s+constant\s+(alphax|alphay|betax1|betax2|betay1|betay2|gammax1|gammax2|gammay1|gammay2|deltax1|deltax2|deltay1|deltay2|IC\d+x|IC\d+y)\s*=\s*(\d+)\s*;/g;
  for (const match of source.matchAll(pattern)) found[match[1]] = match[2];
  return found;
}

describe('committed development key material (F1)', function () {
  it('commits every artifact the test suite reads', function () {
    for (const [name, file] of Object.entries(COMMITTED)) {
      assert.ok(fs.existsSync(file), `missing ${rel(file)} (${name}); a fresh clone cannot run the suite`);
    }
  });

  it('records matching hashes and committed paths in keys/ceremony.json', function () {
    const ceremony = readCeremony();
    for (const [name, file] of Object.entries(COMMITTED)) {
      const record = ceremony.artifacts[name];
      assert.ok(record, `keys/ceremony.json has no artifacts.${name}`);
      assert.equal(record.path, rel(file), `artifacts.${name}.path must point at the committed file`);
      assert.equal(record.sha256, sha256(file), `artifacts.${name}.sha256 does not match ${rel(file)}`);
      assert.equal(record.bytes, fs.statSync(file).size, `artifacts.${name}.bytes does not match ${rel(file)}`);
    }
  });

  it('records the circuit source the key was generated from', function () {
    const ceremony = readCeremony();
    assert.ok(ceremony.circuitSource, 'keys/ceremony.json has no circuitSource record');
    assert.equal(ceremony.circuitSource.path, rel(CIRCUIT));
    assert.equal(
      ceremony.circuitSource.sha256,
      sha256(CIRCUIT),
      'circuits/ThresholdProof.circom changed since the key was generated; run npm run setup -- --write-repo and re-measure',
    );
  });

  it('matches a locally compiled r1cs when build/circuit exists', function (t) {
    if (!fs.existsSync(BUILT_R1CS)) {
      t.skip('no build/circuit to compare against (fresh clone)');
      return;
    }
    assert.equal(
      sha256(BUILT_R1CS),
      sha256(COMMITTED.r1cs),
      'build/circuit/ThresholdProof.r1cs differs from the committed r1cs; the circuit source changed without re-keying',
    );
  });

  it('embeds the committed verification key in contracts/Verifier.sol', function () {
    const source = fs.readFileSync(VERIFIER, 'utf8');
    const constants = parseVerifierConstants(source);
    const expected = solidityExpected(readVkey());
    const names = Object.keys(expected);
    assert.ok(names.length > 15, `parsed only ${names.length} verifier constants`);
    for (const name of names) {
      assert.equal(constants[name], expected[name], `Verifier.sol ${name} does not match keys/verification_key.json`);
    }
    assert.equal(
      Object.keys(constants).length,
      names.length,
      'Verifier.sol has extra vk constants not present in keys/verification_key.json',
    );
  });

  it('proves and verifies using only committed key material', async function () {
    const input = {
      actualAmount: MAX64.toString(),
      threshold: '3000',
      orderId: '1',
      supplier: '161',
      chainId: '31337',
      verifyingContract: '178',
      registryEpoch: '1',
    };
    assert.ok(P > 0n);
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      input,
      COMMITTED.wasm,
      COMMITTED.zkey,
    );
    assert.equal(
      await snarkjs.groth16.verify(readVkey(), publicSignals, proof),
      true,
      'proof from the committed wasm + zkey did not verify against the committed verification key',
    );
  });
});
