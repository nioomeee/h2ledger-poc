'use strict';

const { expect } = require('chai');
const { ethers } = require('hardhat');
const {
  deployFixture,
  makeProof,
  proofForOrder,
  createOrder,
  latestTimestamp,
} = require('./helpers');

const STATUS = { None: 0, Created: 1, Fulfilled: 2, Cancelled: 3, Expired: 4 };
const FIELD_MODULUS =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

async function deployWithToken(token) {
  const [, buyer, supplier, other, treasury] = await ethers.getSigners();
  const Verifier = await ethers.getContractFactory('Groth16Verifier');
  const verifier = await Verifier.deploy();
  await verifier.waitForDeployment();
  const Settlement = await ethers.getContractFactory('H2LedgerSettlement');
  const settlement = await Settlement.deploy(
    await token.getAddress(),
    await verifier.getAddress(),
    treasury.address,
    ethers.parseEther('1'),
    1n,
  );
  await settlement.waitForDeployment();
  await token.mint(buyer.address, ethers.parseEther('1000000'));
  await token.mint(supplier.address, ethers.parseEther('1000000'));
  await token.connect(buyer).approve(await settlement.getAddress(), ethers.MaxUint256);
  await token.connect(supplier).approve(await settlement.getAddress(), ethers.MaxUint256);
  return { buyer, supplier, other, treasury, verifier, settlement };
}

describe('H2LedgerSettlement proof binding and token handling', function () {
  let ctx;

  beforeEach(async function () {
    ctx = await deployFixture();
  });

  it('rejects a proof generated for a different order id', async function () {
    const { buyer, supplier, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;
    const order1 = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const order2 = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const proof = await proofForOrder(settlement, order1, 20n);

    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(order2, proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('orderId mismatch');

    // The same proof is valid for its own order.
    await settlement
      .connect(supplier)
      .submitThresholdProof(order1, proof.pA, proof.pB, proof.pC, proof.pubSignals);
    expect(Number((await settlement.orders(order1)).status)).to.equal(STATUS.Fulfilled);
  });

  it('rejects mutation of each public signal', async function () {
    const { buyer, supplier, other, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;
    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const proof = await proofForOrder(settlement, orderId, 20n);

    const mutations = [
      { index: 0, value: 11n, reason: 'threshold mismatch' },
      { index: 1, value: orderId + 1n, reason: 'orderId mismatch' },
      { index: 2, value: BigInt(other.address), reason: 'supplier mismatch' },
      { index: 3, value: 1n, reason: 'chainId mismatch' },
      { index: 4, value: BigInt(other.address), reason: 'verifyingContract mismatch' },
      { index: 5, value: 2n, reason: 'registry epoch mismatch' },
    ];

    for (const mutation of mutations) {
      const pubSignals = [...proof.pubSignals];
      pubSignals[mutation.index] = mutation.value.toString();
      await expect(
        settlement
          .connect(supplier)
          .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, pubSignals),
      ).to.be.revertedWith(mutation.reason);
    }
  });

  it('rejects a valid proof whose public signals were replaced with another order', async function () {
    const { buyer, supplier, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;
    const order1 = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const order2 = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const proof = await proofForOrder(settlement, order1, 20n);
    const pubSignals = [...proof.pubSignals];
    pubSignals[1] = order2.toString();

    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(order2, proof.pA, proof.pB, proof.pC, pubSignals),
    ).to.be.revertedWith('invalid proof');
  });

  it('rejects a malformed proof', async function () {
    const { buyer, supplier, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;
    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const proof = await proofForOrder(settlement, orderId, 20n);
    const pA = [...proof.pA];
    pA[0] = FIELD_MODULUS.toString();

    await expect(
      settlement.connect(supplier).submitThresholdProof(orderId, pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('invalid proof');
  });

  it('direct verifier call proves the generated ABI and signal order', async function () {
    const { supplier, settlement } = ctx;
    const proof = await makeProof({
      actual: 5000n,
      threshold: 3000n,
      orderId: 42n,
      supplier: BigInt(supplier.address),
      chainId: 31337n,
      verifyingContract: BigInt(await settlement.getAddress()),
      registryEpoch: 1n,
    });

    expect(
      await ctx.verifier.verifyProof(proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.equal(true);

    const tampered = [...proof.pubSignals];
    tampered[1] = '43';
    expect(await ctx.verifier.verifyProof(proof.pA, proof.pB, proof.pC, tampered)).to.equal(
      false,
    );
  });

  it('blocks a reentrant createOrder from a malicious token', async function () {
    const Token = await ethers.getContractFactory('ReentrantERC20');
    const token = await Token.deploy();
    await token.waitForDeployment();
    const env = await deployWithToken(token);
    const { buyer, supplier, other, settlement } = env;

    const expiry = (await latestTimestamp()) + 3600n;
    const payload = settlement.interface.encodeFunctionData('createOrder', [
      other.address,
      1n,
      0n,
      expiry,
    ]);
    await token.setReentry(await settlement.getAddress(), payload);

    await settlement
      .connect(buyer)
      .createOrder(supplier.address, ethers.parseEther('1'), 10n, expiry);

    expect(await token.reentryAttempted()).to.equal(true);
    expect(await token.reentrySucceeded()).to.equal(false);
    expect(await settlement.nextOrderId()).to.equal(2n);
  });

  it('rejects a fee-on-transfer pull', async function () {
    const Token = await ethers.getContractFactory('FeeOnTransferERC20');
    const token = await Token.deploy();
    await token.waitForDeployment();
    const { buyer, supplier, settlement } = await deployWithToken(token);

    await expect(
      settlement
        .connect(buyer)
        .createOrder(supplier.address, ethers.parseEther('1'), 10n, (await latestTimestamp()) + 3600n),
    ).to.be.revertedWith('fee-on-transfer unsupported');
  });

  it('rejects a fee-on-transfer push and leaves the order open', async function () {
    const Token = await ethers.getContractFactory('FeeOnTransferERC20');
    const token = await Token.deploy();
    await token.waitForDeployment();
    const { buyer, supplier, settlement } = await deployWithToken(token);
    const expiry = (await latestTimestamp()) + 3600n;

    await token.setFeeOnPull(false);
    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const proof = await proofForOrder(settlement, orderId, 20n);

    await token.setFeeOnPush(true);
    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('fee-on-transfer unsupported');
    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Created);

    await token.setFeeOnPush(false);
    await settlement
      .connect(supplier)
      .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals);
    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Fulfilled);
  });

  it('rejects a false-returning token', async function () {
    const Token = await ethers.getContractFactory('FalseReturnERC20');
    const token = await Token.deploy();
    await token.waitForDeployment();
    const { buyer, supplier, settlement } = await deployWithToken(token);

    await expect(
      settlement
        .connect(buyer)
        .createOrder(supplier.address, ethers.parseEther('1'), 10n, (await latestTimestamp()) + 3600n),
    ).to.be.reverted;
  });

  it('blocks a blacklisting token', async function () {
    const Token = await ethers.getContractFactory('BlacklistingERC20');
    const token = await Token.deploy();
    await token.waitForDeployment();
    const { buyer, supplier, settlement } = await deployWithToken(token);
    const expiry = (await latestTimestamp()) + 3600n;

    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const proof = await proofForOrder(settlement, orderId, 20n);

    // The token blacklists the supplier, so the payment push reverts.
    await token.blacklist(supplier.address, true);
    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('blacklisted');

    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Created);
  });

  it('blocks a pausable token', async function () {
    const Token = await ethers.getContractFactory('PausableERC20');
    const token = await Token.deploy();
    await token.waitForDeployment();
    const { buyer, supplier, settlement } = await deployWithToken(token);
    const expiry = (await latestTimestamp()) + 3600n;

    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const proof = await proofForOrder(settlement, orderId, 20n);

    // Pausing blocks the payment push.
    await token.setPaused(true);
    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('paused');

    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Created);
  });
});
