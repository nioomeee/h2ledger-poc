'use strict';

const fs = require('node:fs');
const path = require('node:path');
const snarkjs = require('snarkjs');
const { ethers } = require('hardhat');

const ROOT = path.resolve(__dirname, '..', '..');
const WASM = path.join(ROOT, 'build', 'circuit', 'ThresholdProof_js', 'ThresholdProof.wasm');
const ZKEY = path.join(ROOT, 'build', 'ceremony', 'ThresholdProof_0003.zkey');

function assertArtifacts() {
  for (const file of [WASM, ZKEY]) {
    if (!fs.existsSync(file)) {
      throw new Error(`missing ${file}; run: npm run setup`);
    }
  }
}

async function deployFixture() {
  assertArtifacts();
  const [deployer, buyer, supplier, other, treasury] = await ethers.getSigners();

  const Token = await ethers.getContractFactory('MockERC20');
  const token = await Token.deploy('H2 USD', 'H2USD');
  await token.waitForDeployment();

  const Verifier = await ethers.getContractFactory('Groth16Verifier');
  const verifier = await Verifier.deploy();
  await verifier.waitForDeployment();

  const Settlement = await ethers.getContractFactory('H2LedgerSettlement');
  const probeDeposit = ethers.parseEther('1');
  const registryEpoch = 1n;
  const settlement = await Settlement.deploy(
    await token.getAddress(),
    await verifier.getAddress(),
    treasury.address,
    probeDeposit,
    registryEpoch,
  );
  await settlement.waitForDeployment();

  await token.mint(buyer.address, ethers.parseEther('1000000'));
  await token.mint(supplier.address, ethers.parseEther('1000000'));
  await token.connect(buyer).approve(await settlement.getAddress(), ethers.MaxUint256);
  await token.connect(supplier).approve(await settlement.getAddress(), ethers.MaxUint256);

  return {
    deployer,
    buyer,
    supplier,
    other,
    treasury,
    token,
    verifier,
    settlement,
    probeDeposit,
    registryEpoch,
  };
}

async function makeProof({
  actual,
  threshold,
  orderId,
  supplier,
  chainId,
  verifyingContract,
  registryEpoch,
}) {
  assertArtifacts();
  const input = {
    actualAmount: actual.toString(),
    threshold: threshold.toString(),
    orderId: orderId.toString(),
    supplier: BigInt(supplier).toString(),
    chainId: chainId.toString(),
    verifyingContract: BigInt(verifyingContract).toString(),
    registryEpoch: registryEpoch.toString(),
  };
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
  const callData = await snarkjs.groth16.exportSolidityCallData(proof, publicSignals);
  const [pA, pB, pC, pubSignals] = JSON.parse('[' + callData + ']');
  return { input, proof, publicSignals, pA, pB, pC, pubSignals };
}

async function proofForOrder(settlement, orderId, actual) {
  const order = await settlement.orders(orderId);
  const chainId = (await ethers.provider.getNetwork()).chainId;
  const epoch = await settlement.registryEpoch();
  return makeProof({
    actual,
    threshold: order.threshold,
    orderId,
    supplier: order.supplier,
    chainId,
    verifyingContract: await settlement.getAddress(),
    registryEpoch: epoch,
  });
}

async function createOrder(settlement, buyer, supplier, paymentAmount, threshold, expiry) {
  const tx = await settlement
    .connect(buyer)
    .createOrder(supplier.address, paymentAmount, threshold, expiry);
  const receipt = await tx.wait();
  for (const log of receipt.logs) {
    try {
      const parsed = settlement.interface.parseLog(log);
      if (parsed && parsed.name === 'OrderCreated') return parsed.args.orderId;
    } catch {
      // Not a settlement log.
    }
  }
  throw new Error('OrderCreated event not found');
}

async function advanceTime(seconds) {
  await ethers.provider.send('evm_increaseTime', [Number(seconds)]);
  await ethers.provider.send('evm_mine', []);
}

async function latestTimestamp() {
  const block = await ethers.provider.getBlock('latest');
  return BigInt(block.timestamp);
}

module.exports = {
  ROOT,
  WASM,
  ZKEY,
  assertArtifacts,
  deployFixture,
  makeProof,
  proofForOrder,
  createOrder,
  advanceTime,
  latestTimestamp,
};
