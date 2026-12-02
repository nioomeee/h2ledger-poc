'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before } = require('node:test');
const snarkjs = require('snarkjs');

const ROOT = path.resolve(__dirname, '..', '..');
const BUILD = path.join(ROOT, 'build', 'circuit');
const WASM = path.join(BUILD, 'ThresholdProof_js', 'ThresholdProof.wasm');
const R1CS = path.join(BUILD, 'ThresholdProof.r1cs');
const ZKEY = path.join(ROOT, 'build', 'ceremony', 'ThresholdProof_0003.zkey');
const VKEY = path.join(ROOT, 'keys', 'verification_key.json');
const SNARKJS = path.join(ROOT, 'node_modules', 'snarkjs', 'build', 'cli.cjs');
const TMP = path.join(ROOT, 'build', 'circuit-test');
const P = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const MAX64 = 2n ** 64n - 1n;

function input(overrides = {}) {
  return {
    actualAmount: '5000',
    threshold: '3000',
    orderId: '1',
    supplier: '161',
    chainId: '31337',
    verifyingContract: '178',
    registryEpoch: '1',
    ...overrides,
  };
}

async function prove(overrides = {}) {
  const inp = input(overrides);
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(inp, WASM, ZKEY);
  return { inp, proof, publicSignals };
}

describe('ThresholdProof circuit', function () {
  before(function () {
    for (const file of [WASM, R1CS, ZKEY, VKEY]) {
      assert.ok(fs.existsSync(file), `missing ${file}; run npm run setup`);
    }
    fs.mkdirSync(TMP, { recursive: true });
  });

  it('has the expected R1CS shape', function () {
    const r = spawnSync(process.execPath, [SNARKJS, 'r1cs', 'info', R1CS], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    const out = `${r.stdout}${r.stderr}`;
    assert.match(out, /# of Wires: 202/);
    assert.match(out, /# of Constraints: 198/);
    assert.match(out, /# of Private Inputs: 1/);
    assert.match(out, /# of Public Inputs: 6/);
    assert.match(out, /# of Outputs: 0/);
  });

  const validCases = [
    ['actual > threshold', { actualAmount: '5000', threshold: '3000' }],
    ['actual == threshold', { actualAmount: '3000', threshold: '3000' }],
    ['zero >= zero', { actualAmount: '0', threshold: '0' }],
    ['max64 >= max64', { actualAmount: MAX64.toString(), threshold: MAX64.toString() }],
  ];

  for (const [name, values] of validCases) {
    it(`accepts ${name}`, async function () {
      const { proof, publicSignals } = await prove(values);
      assert.equal(await snarkjs.groth16.verify(JSON.parse(fs.readFileSync(VKEY, 'utf8')), publicSignals, proof), true);
    });
  }

  const invalidCases = [
    ['actual < threshold (old false statement)', { actualAmount: '5', threshold: '10' }],
    ['actual = 2^64', { actualAmount: (2n ** 64n).toString(), threshold: '10' }],
    ['threshold = 2^64', { actualAmount: '5', threshold: (2n ** 64n).toString() }],
    ['threshold = p-1', { actualAmount: '5', threshold: (P - 1n).toString() }],
    ['actual = p-1', { actualAmount: (P - 1n).toString(), threshold: '10' }],
  ];

  for (const [name, values] of invalidCases) {
    it(`rejects at witness generation: ${name}`, async function () {
      await assert.rejects(() => prove(values));
    });
  }

  it('rejects every mutated public input', async function () {
    const { proof, publicSignals } = await prove();
    const vkey = JSON.parse(fs.readFileSync(VKEY, 'utf8'));
    assert.equal(await snarkjs.groth16.verify(vkey, publicSignals, proof), true);

    const mutations = [
      [0, '3001'],
      [1, '2'],
      [2, '162'],
      [3, '1'],
      [4, '179'],
      [5, '2'],
    ];
    for (const [index, value] of mutations) {
      const tampered = [...publicSignals];
      tampered[index] = value;
      assert.equal(
        await snarkjs.groth16.verify(vkey, tampered, proof),
        false,
        `public signal ${index} mutation was not rejected`,
      );
    }
  });

  it('rejects a tampered proof', async function () {
    const { proof, publicSignals } = await prove();
    const vkey = JSON.parse(fs.readFileSync(VKEY, 'utf8'));
    const tampered = JSON.parse(JSON.stringify(proof));
    tampered.pi_a[0] = (BigInt(tampered.pi_a[0]) + 1n).toString();
    assert.equal(await snarkjs.groth16.verify(vkey, publicSignals, tampered), false);
  });

  it('rejects a tampered witness binary', function () {
    const inp = input();
    const inpPath = path.join(TMP, 'witness.input.json');
    const wtnsPath = path.join(TMP, 'witness.wtns');
    const badPath = path.join(TMP, 'witness-tampered.wtns');
    fs.writeFileSync(inpPath, JSON.stringify(inp));
    let r = spawnSync(
      process.execPath,
      [SNARKJS, 'wtns', 'calculate', WASM, inpPath, wtnsPath],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr || r.stdout);

    const buf = fs.readFileSync(wtnsPath);
    const tampered = Buffer.from(buf);
    // Flip a byte well inside the witness body, not the header.
    const offset = Math.floor(tampered.length / 2);
    tampered[offset] ^= 0xff;
    fs.writeFileSync(badPath, tampered);

    r = spawnSync(process.execPath, [SNARKJS, 'wtns', 'check', R1CS, badPath], {
      encoding: 'utf8',
    });
    assert.notEqual(r.status, 0, 'tampered witness unexpectedly passed wtns check');
  });
});
