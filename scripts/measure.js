#!/usr/bin/env node
/*
 * Records on-chain gas and off-chain proving costs.
 *
 * Run through Hardhat so the in-process EVM and ethers helpers are available:
 *   npx hardhat run scripts/measure.js
 *
 * Outputs:
 *   logs/measurements.json  machine-readable results
 *   logs/measurements.log   human-readable transcript
 *
 * The numbers are for the local Hardhat network (chain id 31337, cancun) and
 * the pinned solc settings in hardhat.config.js. They are not mainnet numbers.
 */
'use strict';

const { execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const snarkjs = require('snarkjs');
const hre = require('hardhat');

const ROOT = path.resolve(__dirname, '..');
const LOG = path.join(ROOT, 'logs', 'measurements.log');
const JSON_OUT = path.join(ROOT, 'logs', 'measurements.json');
const WORK = path.join(ROOT, 'build', 'measure');
const WASM = path.join(ROOT, 'keys', 'ThresholdProof.wasm');
const ZKEY = path.join(ROOT, 'keys', 'ThresholdProof.zkey');
const VKEY = path.join(ROOT, 'keys', 'verification_key.json');
const PROOF_COUNT = 32;
const WARMUP_COUNT = 1;

fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.writeFileSync(LOG, '');

const lines = [];
function log(line = '') {
  lines.push(line);
  process.stdout.write(line + '\n');
}

function flush() {
  fs.writeFileSync(LOG, lines.join('\n') + '\n');
}

function nowMs() {
  return Number(process.hrtime.bigint() / 1000n) / 1000;
}

function stats(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((a, b) => a + b, 0);
  const mean = sum / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  const median =
    sorted.length % 2 === 1
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return {
    n: values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    mean,
    median,
    stddev: Math.sqrt(variance),
  };
}

function round(value, digits = 3) {
  if (value === null || value === undefined) return value;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function statsRounded(values) {
  const s = stats(values);
  if (!s) return null;
  return {
    n: s.n,
    min: round(s.min),
    max: round(s.max),
    mean: round(s.mean),
    median: round(s.median),
    stddev: round(s.stddev),
  };
}

function git(command) {
  try {
    return execSync(command, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'UNKNOWN';
  }
}

// F2: only *tracked* files outside logs/ count as dirt. The logs/ transcripts
// are rewritten by the run itself; untracked scratch files are not created by
// it. keys/ceremony.json is no longer excluded: the ceremony is no longer part
// of a reproduction run, so that record has to stay byte-identical.
function gitSourceDirty() {
  return (
    git('git status --porcelain --untracked-files=no -- . ":(exclude)logs"')
      .length > 0
  );
}

function assertArtifacts() {
  for (const file of [WASM, ZKEY, VKEY]) {
    if (!fs.existsSync(file)) {
      throw new Error(`missing ${file}; the development key is committed under keys/`);
    }
  }
}

async function advanceTime(seconds) {
  await hre.network.provider.send('evm_increaseTime', [Number(seconds)]);
  await hre.network.provider.send('evm_mine', []);
}

async function latestTimestamp() {
  const block = await hre.ethers.provider.getBlock('latest');
  return BigInt(block.timestamp);
}

async function createOrder(settlement, buyer, supplier, paymentAmount, threshold, expiry) {
  const tx = await settlement
    .connect(buyer)
    .createOrder(supplier.address, paymentAmount, threshold, expiry);
  const receipt = await tx.wait();
  for (const entry of receipt.logs) {
    try {
      const parsed = settlement.interface.parseLog(entry);
      if (parsed && parsed.name === 'OrderCreated') {
        return { orderId: parsed.args.orderId, gasUsed: receipt.gasUsed, txHash: receipt.hash };
      }
    } catch {
      // Not a settlement log.
    }
  }
  throw new Error('OrderCreated event not found');
}

async function makeProof({ actual, threshold, orderId, supplier, chainId, verifyingContract, registryEpoch }, label) {
  const input = {
    actualAmount: actual.toString(),
    threshold: threshold.toString(),
    orderId: orderId.toString(),
    supplier: BigInt(supplier).toString(),
    chainId: chainId.toString(),
    verifyingContract: BigInt(verifyingContract).toString(),
    registryEpoch: registryEpoch.toString(),
  };
  const inputPath = path.join(WORK, `${label}.input.json`);
  const wtnsPath = path.join(WORK, `${label}.wtns`);
  fs.writeFileSync(inputPath, JSON.stringify(input, null, 2) + '\n');

  const witnessStart = nowMs();
  await snarkjs.wtns.calculate(input, WASM, wtnsPath);
  const witnessMs = nowMs() - witnessStart;

  const proveStart = nowMs();
  const { proof, publicSignals } = await snarkjs.groth16.prove(ZKEY, wtnsPath);
  const proveMs = nowMs() - proveStart;

  const verifyStart = nowMs();
  const verified = await snarkjs.groth16.verify(JSON.parse(fs.readFileSync(VKEY, 'utf8')), publicSignals, proof);
  const verifyMs = nowMs() - verifyStart;
  if (!verified) throw new Error(`off-chain verification failed for ${label}`);

  const callData = await snarkjs.groth16.exportSolidityCallData(proof, publicSignals);
  const [pA, pB, pC, pubSignals] = JSON.parse('[' + callData + ']');
  return { input, proof, publicSignals, pA, pB, pC, pubSignals, witnessMs, proveMs, verifyMs };
}

function invalidButWellFormedProof(proof) {
  // Replace pi_c with pi_a. Both are valid G1 points, so the pairing precompile
  // is not fed malformed coordinates; the verification equation is simply false.
  const tampered = JSON.parse(JSON.stringify(proof));
  tampered.pi_c = [proof.pi_a[0], proof.pi_a[1]];
  return tampered;
}

function malformedProof(proof) {
  // Shift one G1 coordinate. This is not guaranteed to stay on the curve and is
  // used only to measure the malformed-input path.
  const tampered = JSON.parse(JSON.stringify(proof));
  tampered.pi_a[0] = (BigInt(tampered.pi_a[0]) + 1n).toString();
  return tampered;
}

async function measureRevert(settlement, supplier, orderId, proof, gasLimit) {
  try {
    const tx = await settlement
      .connect(supplier)
      .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals, { gasLimit });
    const receipt = await tx.wait();
    return { gasUsed: Number(receipt.gasUsed), error: 'UNEXPECTED SUCCESS', txHash: receipt.hash };
  } catch (error) {
    const txHash = error.transactionHash || error.receipt?.hash || null;
    let gasUsed = error.receipt?.gasUsed !== undefined ? Number(error.receipt.gasUsed) : null;
    if (gasUsed === null && txHash) {
      try {
        const receipt = await hre.ethers.provider.getTransactionReceipt(txHash);
        if (receipt) gasUsed = Number(receipt.gasUsed);
      } catch {
        // Leave gasUsed null and report NOT MEASURED.
      }
    }
    return { gasUsed, error: error.shortMessage || error.message, txHash };
  }
}

async function submit(settlement, supplier, orderId, proof, overrides = {}) {
  const tx = await settlement
    .connect(supplier)
    .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals, overrides);
  return tx.wait();
}

async function main() {
  assertArtifacts();
  const { ethers } = hre;
  const [deployer, buyer, supplier, other, treasury] = await ethers.getSigners();
  const network = await ethers.provider.getNetwork();
  const chainId = network.chainId;
  const probeDeposit = ethers.parseEther('1');
  const registryEpoch = 1n;
  const expiry = (await latestTimestamp()) + 86400n;

  log('H2Ledger measurements');
  log(`timestamp=${new Date().toISOString()}`);
  log(`git_commit=${git('git rev-parse HEAD')}`);
  log(`git_dirty=${gitSourceDirty() ? 'yes' : 'no'}`);
  log('git_dirty_policy=tracked files outside logs/; untracked files excluded');
  log(`node=${process.version}`);
  log(`platform=${process.platform} ${process.arch}`);
  log(`os=${os.type()} ${os.release()}`);
  log(`cpu=${os.cpus()[0]?.model || 'unknown'}`);
  log(`cpu_cores=${os.cpus().length}`);
  log(`ram_bytes=${os.totalmem()}`);
  log(`chain_id=${chainId}`);
  log(`hardfork=${hre.network.config.hardfork || 'default'}`);
  log(`solc=${hre.config.solidity.compilers[0].version}`);
  log(`optimizer_runs=${hre.config.solidity.compilers[0].settings.optimizer.runs}`);
  log(`evm_version=${hre.config.solidity.compilers[0].settings.evmVersion}`);
  log(`proof_count=${PROOF_COUNT}`);
  log(`warmup_count=${WARMUP_COUNT}`);
  log('');

  const Token = await ethers.getContractFactory('MockERC20');
  const token = await Token.deploy('H2 USD', 'H2USD');
  const tokenReceipt = await token.deploymentTransaction().wait();

  const Verifier = await ethers.getContractFactory('Groth16Verifier');
  const verifier = await Verifier.deploy();
  const verifierReceipt = await verifier.deploymentTransaction().wait();

  const Harness = await ethers.getContractFactory('VerifierHarness');
  const harness = await Harness.deploy(await verifier.getAddress());
  const harnessReceipt = await harness.deploymentTransaction().wait();

  const Settlement = await ethers.getContractFactory('H2LedgerSettlement');
  const settlement = await Settlement.deploy(
    await token.getAddress(),
    await verifier.getAddress(),
    treasury.address,
    probeDeposit,
    registryEpoch,
  );
  const settlementReceipt = await settlement.deploymentTransaction().wait();

  await token.mint(buyer.address, ethers.parseEther('1000000'));
  await token.connect(buyer).approve(await settlement.getAddress(), ethers.MaxUint256);

  const codeSize = async (address) => (await ethers.provider.getCode(address)).length / 2 - 1;

  const deployments = {
    token: {
      gasUsed: Number(tokenReceipt.gasUsed),
      bytecodeBytes: await codeSize(await token.getAddress()),
      address: await token.getAddress(),
    },
    verifier: {
      gasUsed: Number(verifierReceipt.gasUsed),
      bytecodeBytes: await codeSize(await verifier.getAddress()),
      address: await verifier.getAddress(),
    },
    settlement: {
      gasUsed: Number(settlementReceipt.gasUsed),
      bytecodeBytes: await codeSize(await settlement.getAddress()),
      address: await settlement.getAddress(),
    },
  };
  log('DEPLOYMENT');
  for (const [name, info] of Object.entries(deployments)) {
    log(`${name}: gasUsed=${info.gasUsed} bytecodeBytes=${info.bytecodeBytes} address=${info.address}`);
  }
  log('');

  // Warm-up: not counted in the 32 measured proofs.
  const warmupStart = nowMs();
  await makeProof(
    {
      actual: 12345n,
      threshold: 10000n,
      orderId: 999999n,
      supplier: supplier.address,
      chainId,
      verifyingContract: await settlement.getAddress(),
      registryEpoch,
    },
    'warmup',
  );
  const warmupMs = nowMs() - warmupStart;
  log(`WARMUP total_ms=${round(warmupMs)} (not included in statistics)`);
  log('');

  const perProof = [];
  const createGas = [];
  const submitGas = [];
  const witnessMs = [];
  const proveMs = [];
  const verifyMs = [];
  let verifierCallGas = null;
  let verifierCallTx = null;

  log(`MEASURED PROOFS (${PROOF_COUNT} distinct orders and proofs)`);
  for (let i = 0; i < PROOF_COUNT; i++) {
    const threshold = 1000n + BigInt(i) * 137n;
    const actual = threshold + 1n + BigInt(i % 17);
    const payment = ethers.parseEther('1') + BigInt(i);

    const created = await createOrder(settlement, buyer, supplier, payment, threshold, expiry);
    createGas.push(Number(created.gasUsed));

    const proof = await makeProof(
      {
        actual,
        threshold,
        orderId: created.orderId,
        supplier: supplier.address,
        chainId,
        verifyingContract: await settlement.getAddress(),
        registryEpoch,
      },
      `proof-${i}`,
    );

    if (i === 0) {
      const verifyReceipt = await harness
        .connect(supplier)
        .verify(proof.pA, proof.pB, proof.pC, proof.pubSignals)
        .then((tx) => tx.wait());
      verifierCallGas = Number(verifyReceipt.gasUsed);
      verifierCallTx = verifyReceipt.hash;
    }

    const receipt = await submit(settlement, supplier, created.orderId, proof);
    submitGas.push(Number(receipt.gasUsed));
    witnessMs.push(proof.witnessMs);
    proveMs.push(proof.proveMs);
    verifyMs.push(proof.verifyMs);

    perProof.push({
      index: i,
      orderId: created.orderId.toString(),
      threshold: threshold.toString(),
      actualAmount: actual.toString(),
      paymentAmount: payment.toString(),
      createGasUsed: Number(created.gasUsed),
      submitGasUsed: Number(receipt.gasUsed),
      witnessMs: round(proof.witnessMs),
      proveMs: round(proof.proveMs),
      verifyMs: round(proof.verifyMs),
      txHash: receipt.hash,
      publicSignals: proof.publicSignals,
    });

    log(
      `proof[${i}] orderId=${created.orderId} threshold=${threshold} actual=${actual} ` +
        `createGas=${created.gasUsed} submitGas=${receipt.gasUsed} ` +
        `witness_ms=${round(proof.witnessMs)} prove_ms=${round(proof.proveMs)} ` +
        `verify_ms=${round(proof.verifyMs)} tx=${receipt.hash}`,
    );
  }

  const createStats = statsRounded(createGas.map(Number));
  const submitStats = statsRounded(submitGas.map(Number));
  const witnessStats = statsRounded(witnessMs);
  const proveStats = statsRounded(proveMs);
  const verifyStats = statsRounded(verifyMs);
  log('');
  log(`CREATE_ORDER_GAS ${JSON.stringify(createStats)}`);
  log(`SUBMIT_VALID_GAS ${JSON.stringify(submitStats)}`);
  log(`WITNESS_MS ${JSON.stringify(witnessStats)}`);
  log(`PROVE_MS ${JSON.stringify(proveStats)}`);
  log(`OFFCHAIN_VERIFY_MS ${JSON.stringify(verifyStats)}`);
  log(
    `VERIFIER_CALL_GAS ${verifierCallGas === null ? 'NOT MEASURED' : verifierCallGas} ` +
      `(harness deployment gas=${harnessReceipt.gasUsed}; measurement-only contract)`,
  );
  log('');

  // Failed-proof path: a valid proof with pi_c replaced by pi_a. Both points are
  // well-formed, so this reaches the pairing check and reverts with "invalid
  // proof" without relying on malformed-curve-point behaviour.
  const failExpiry = (await latestTimestamp()) + 5n;
  const failOrder = await createOrder(
    settlement,
    buyer,
    supplier,
    ethers.parseEther('1'),
    10n,
    failExpiry,
  );
  const failProof = await makeProof(
    {
      actual: 20n,
      threshold: 10n,
      orderId: failOrder.orderId,
      supplier: supplier.address,
      chainId,
      verifyingContract: await settlement.getAddress(),
      registryEpoch,
    },
    'failed-proof',
  );
  const badProof = invalidButWellFormedProof(failProof.proof);
  const badCallData = await snarkjs.groth16.exportSolidityCallData(badProof, failProof.publicSignals);
  const [badPA, badPB, badPC, badPub] = JSON.parse('[' + badCallData + ']');

  const failed = await measureRevert(
    settlement,
    supplier,
    failOrder.orderId,
    { pA: badPA, pB: badPB, pC: badPC, pubSignals: badPub },
    1_000_000,
  );

  const malformed = malformedProof(failProof.proof);
  const malformedCallData = await snarkjs.groth16.exportSolidityCallData(
    malformed,
    failProof.publicSignals,
  );
  const [malformedPA, malformedPB, malformedPC, malformedPub] = JSON.parse(
    '[' + malformedCallData + ']',
  );
  const malformedResult = await measureRevert(
    settlement,
    supplier,
    failOrder.orderId,
    { pA: malformedPA, pB: malformedPB, pC: malformedPC, pubSignals: malformedPub },
    3_000_000,
  );

  const failStatus = Number((await settlement.orders(failOrder.orderId)).status);
  log('FAILED PROOF (well-formed but false)');
  log(`error=${failed.error}`);
  log(`tx=${failed.txHash || 'none'}`);
  log(`gasUsed=${failed.gasUsed === null ? 'NOT MEASURED' : failed.gasUsed}`);
  log(`order_status_after=${failStatus} (1=Created)`);
  log('');
  log('FAILED PROOF (malformed G1 coordinate, 3,000,000 gas limit)');
  log(`error=${malformedResult.error}`);
  log(`tx=${malformedResult.txHash || 'none'}`);
  log(`gasUsed=${malformedResult.gasUsed === null ? 'NOT MEASURED' : malformedResult.gasUsed}`);
  log(`order_status_after=${failStatus} (1=Created)`);
  log('');

  // Refund path.
  const refundExpiry = (await latestTimestamp()) + 5n;
  const refundOrder = await createOrder(
    settlement,
    buyer,
    supplier,
    ethers.parseEther('2'),
    10n,
    refundExpiry,
  );
  await advanceTime(10);
  const refundReceipt = await settlement.connect(other).refundExpired(refundOrder.orderId).then((tx) => tx.wait());
  log('REFUND EXPIRED');
  log(`orderId=${refundOrder.orderId} gasUsed=${refundReceipt.gasUsed} tx=${refundReceipt.hash}`);
  log('');

  // Cancellation/forfeit path.
  const cancelOrder = await createOrder(
    settlement,
    buyer,
    supplier,
    ethers.parseEther('3'),
    10n,
    expiry,
  );
  const cancelReceipt = await settlement.connect(buyer).cancelOrder(cancelOrder.orderId).then((tx) => tx.wait());
  log('CANCEL / FORFEIT');
  log(`orderId=${cancelOrder.orderId} gasUsed=${cancelReceipt.gasUsed} tx=${cancelReceipt.hash}`);
  log('');

  // The only open order should now be the failed-proof order. Check the escrow
  // balance against its recorded amounts, then refund it to end at zero.
  const failOrderState = await settlement.orders(failOrder.orderId);
  const openEscrow = failOrderState.paymentAmount + failOrderState.depositAmount;
  const balanceBeforeRefund = await token.balanceOf(await settlement.getAddress());
  await advanceTime(10);
  await settlement.connect(other).refundExpired(failOrder.orderId).then((tx) => tx.wait());
  const balanceAfterRefund = await token.balanceOf(await settlement.getAddress());

  log('CONSERVATION CHECK');
  log(`open_escrow=${openEscrow}`);
  log(`contract_balance_before_final_refund=${balanceBeforeRefund}`);
  log(`match=${balanceBeforeRefund === openEscrow ? 'yes' : 'no'}`);
  log(`contract_balance_after_final_refund=${balanceAfterRefund}`);
  log('');

  const proofCalldataBytes =
    ethers.dataLength(
      settlement.interface.encodeFunctionData('submitThresholdProof', [
        failOrder.orderId,
        failProof.pA,
        failProof.pB,
        failProof.pC,
        failProof.pubSignals,
      ]),
    ) - 4;

  const result = {
    meta: {
      timestamp: new Date().toISOString(),
      gitCommit: git('git rev-parse HEAD'),
      gitDirty: gitSourceDirty(),
      gitDirtyPolicy: 'tracked files outside logs/; untracked files excluded',
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      os: `${os.type()} ${os.release()}`,
      cpu: os.cpus()[0]?.model || 'unknown',
      cpuCores: os.cpus().length,
      ramBytes: os.totalmem(),
      chainId: chainId.toString(),
      hardfork: hre.network.config.hardfork || 'default',
      solc: hre.config.solidity.compilers[0].version,
      optimizerRuns: hre.config.solidity.compilers[0].settings.optimizer.runs,
      evmVersion: hre.config.solidity.compilers[0].settings.evmVersion,
      proofCount: PROOF_COUNT,
      warmupCount: WARMUP_COUNT,
      proofSystem: 'Groth16',
      curve: 'BN254',
      note: 'Local Hardhat network. Not mainnet. Timing varies by host.',
    },
    deployments,
    verifierCall: {
      gasUsed: verifierCallGas,
      txHash: verifierCallTx,
      harnessDeploymentGas: Number(harnessReceipt.gasUsed),
      note: 'VerifierHarness is a measurement-only contract, not part of the settlement protocol.',
    },
    orders: {
      createGas: createStats,
    },
    proofs: {
      count: PROOF_COUNT,
      witnessMs: witnessStats,
      proveMs: proveStats,
      verifyMs: verifyStats,
      submitValidGas: submitStats,
      proofCalldataBytes,
      proofCanonicalBytes: 256,
      publicSignalCount: 6,
    },
    failedProof: {
      gasUsed: failed.gasUsed,
      error: failed.error,
      txHash: failed.txHash,
      orderStatusAfter: failStatus,
      note: 'Well-formed but false proof (pi_c replaced by pi_a).',
    },
    malformedProof: {
      gasUsed: malformedResult.gasUsed,
      error: malformedResult.error,
      txHash: malformedResult.txHash,
      orderStatusAfter: failStatus,
      gasLimit: 3_000_000,
      note: 'Off-curve G1 coordinate; used to measure the malformed-input path.',
    },
    refundExpired: {
      gasUsed: Number(refundReceipt.gasUsed),
      txHash: refundReceipt.hash,
    },
    cancelForfeit: {
      gasUsed: Number(cancelReceipt.gasUsed),
      txHash: cancelReceipt.hash,
    },
    conservation: {
      openEscrow: openEscrow.toString(),
      contractBalanceBeforeFinalRefund: balanceBeforeRefund.toString(),
      match: balanceBeforeRefund === openEscrow,
      contractBalanceAfterFinalRefund: balanceAfterRefund.toString(),
    },
    perProof,
  };

  fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2) + '\n');
  log(`json=${JSON_OUT}`);
  log(`log=${LOG}`);
  log('');
  log('HEADLINE');
  log(`verifier_deploy_gas=${deployments.verifier.gasUsed}`);
  log(`settlement_deploy_gas=${deployments.settlement.gasUsed}`);
  log(`verifier_call_gas=${verifierCallGas === null ? 'NOT MEASURED' : verifierCallGas}`);
  log(`submit_valid_gas_median=${submitStats.median}`);
  log(`submit_valid_gas_min=${submitStats.min}`);
  log(`submit_valid_gas_max=${submitStats.max}`);
  log(`failed_proof_gas=${failed.gasUsed === null ? 'NOT MEASURED' : failed.gasUsed}`);
  log(`malformed_proof_gas=${malformedResult.gasUsed === null ? 'NOT MEASURED' : malformedResult.gasUsed}`);
  log(`witness_ms_median=${witnessStats.median}`);
  log(`prove_ms_median=${proveStats.median}`);
  log(`offchain_verify_ms_median=${verifyStats.median}`);
  flush();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log(`FATAL ${error.stack || error.message}`);
    flush();
    process.exit(1);
  });
