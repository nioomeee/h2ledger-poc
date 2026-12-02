'use strict';

const { expect } = require('chai');
const { ethers } = require('hardhat');
const {
  deployFixture,
  proofForOrder,
  createOrder,
  advanceTime,
  latestTimestamp,
} = require('./helpers');

const STATUS = { None: 0, Created: 1, Fulfilled: 2, Cancelled: 3, Expired: 4 };

describe('H2LedgerSettlement core lifecycle', function () {
  let ctx;

  beforeEach(async function () {
    ctx = await deployFixture();
  });

  it('fulfils an order with a valid proof and returns the deposit to the buyer', async function () {
    const { buyer, supplier, token, settlement, probeDeposit } = ctx;
    const payment = ethers.parseEther('100');
    const threshold = 3000n;
    const expiry = (await latestTimestamp()) + 3600n;

    const buyerBefore = await token.balanceOf(buyer.address);
    const supplierBefore = await token.balanceOf(supplier.address);

    const orderId = await createOrder(settlement, buyer, supplier, payment, threshold, expiry);
    expect(await token.balanceOf(settlement.target)).to.equal(payment + probeDeposit);

    const proof = await proofForOrder(settlement, orderId, 5000n);
    await expect(
      settlement.connect(supplier).submitThresholdProof(
        orderId,
        proof.pA,
        proof.pB,
        proof.pC,
        proof.pubSignals,
      ),
    )
      .to.emit(settlement, 'OrderFulfilled')
      .withArgs(orderId, supplier.address, payment, probeDeposit);

    const order = await settlement.orders(orderId);
    expect(Number(order.status)).to.equal(STATUS.Fulfilled);
    expect(await token.balanceOf(supplier.address)).to.equal(supplierBefore + payment);
    expect(await token.balanceOf(buyer.address)).to.equal(buyerBefore - payment);
    expect(await token.balanceOf(settlement.target)).to.equal(0n);
  });

  it('accepts actualAmount == threshold and the 64-bit boundary', async function () {
    const { buyer, supplier, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;

    const idEq = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      3000n,
      expiry,
    );
    const proofEq = await proofForOrder(settlement, idEq, 3000n);
    await settlement
      .connect(supplier)
      .submitThresholdProof(idEq, proofEq.pA, proofEq.pB, proofEq.pC, proofEq.pubSignals);

    const max = (2n ** 64n) - 1n;
    const idMax = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      max,
      expiry,
    );
    const proofMax = await proofForOrder(settlement, idMax, max);
    await settlement
      .connect(supplier)
      .submitThresholdProof(idMax, proofMax.pA, proofMax.pB, proofMax.pC, proofMax.pubSignals);

    expect(Number((await settlement.orders(idMax)).status)).to.equal(STATUS.Fulfilled);
  });

  it('rejects a second fulfilment of the same order', async function () {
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
    const proof = await proofForOrder(settlement, orderId, 11n);

    await settlement
      .connect(supplier)
      .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals);

    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('order not open');
  });

  it('refunds payment + deposit after expiry and rejects proof submission after expiry', async function () {
    const { buyer, supplier, token, settlement, probeDeposit } = ctx;
    const payment = ethers.parseEther('7');
    const expiry = (await latestTimestamp()) + 10n;
    const orderId = await createOrder(settlement, buyer, supplier, payment, 10n, expiry);
    const proof = await proofForOrder(settlement, orderId, 20n);

    await advanceTime(11);
    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('order expired');

    const before = await token.balanceOf(buyer.address);
    await expect(settlement.connect(ctx.other).refundExpired(orderId))
      .to.emit(settlement, 'OrderExpired')
      .withArgs(orderId, buyer.address, payment, probeDeposit);
    expect(await token.balanceOf(buyer.address)).to.equal(before + payment + probeDeposit);
    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Expired);
    expect(await token.balanceOf(settlement.target)).to.equal(0n);
  });

  it('cancels before expiry, refunds payment, and forfeits the deposit to treasury', async function () {
    const { buyer, supplier, token, settlement, treasury, probeDeposit } = ctx;
    const payment = ethers.parseEther('9');
    const expiry = (await latestTimestamp()) + 3600n;
    const orderId = await createOrder(settlement, buyer, supplier, payment, 10n, expiry);

    const buyerBefore = await token.balanceOf(buyer.address);
    const treasuryBefore = await token.balanceOf(treasury.address);

    await expect(settlement.connect(buyer).cancelOrder(orderId))
      .to.emit(settlement, 'OrderCancelled')
      .withArgs(orderId, buyer.address, payment, probeDeposit);

    expect(await token.balanceOf(buyer.address)).to.equal(buyerBefore + payment);
    expect(await token.balanceOf(treasury.address)).to.equal(treasuryBefore + probeDeposit);
    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Cancelled);
    expect(await token.balanceOf(settlement.target)).to.equal(0n);
  });

  it('rejects cancellation after expiry and refund before expiry', async function () {
    const { buyer, supplier, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 10n;
    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );

    await expect(settlement.connect(buyer).refundExpired(orderId)).to.be.revertedWith(
      'not expired',
    );
    await advanceTime(11);
    await expect(settlement.connect(buyer).cancelOrder(orderId)).to.be.revertedWith(
      'expired; use refundExpired',
    );
  });

  it('rejects cancellation by anyone other than the buyer', async function () {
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
    await expect(settlement.connect(other).cancelOrder(orderId)).to.be.revertedWith('not buyer');
  });

  it('validates order creation inputs', async function () {
    const { buyer, supplier, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;

    await expect(
      settlement.connect(buyer).createOrder(ethers.ZeroAddress, 1n, 0n, expiry),
    ).to.be.revertedWith('bad supplier');
    await expect(
      settlement.connect(buyer).createOrder(await settlement.getAddress(), 1n, 0n, expiry),
    ).to.be.revertedWith('bad supplier');
    await expect(
      settlement.connect(buyer).createOrder(supplier.address, 0n, 0n, expiry),
    ).to.be.revertedWith('zero payment');
    await expect(
      settlement.connect(buyer).createOrder(supplier.address, 1n, 2n ** 64n, expiry),
    ).to.be.revertedWith('threshold >= 2^64');
    await expect(
      settlement.connect(buyer).createOrder(supplier.address, 1n, 0n, await latestTimestamp()),
    ).to.be.revertedWith('expiry not future');
  });

  it('rejects a proof submitted by someone other than the order supplier', async function () {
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
    await expect(
      settlement
        .connect(other)
        .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals),
    ).to.be.revertedWith('not supplier');
  });

  it('fails with an insufficient gas limit and succeeds on retry', async function () {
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

    const estimate = await settlement
      .connect(supplier)
      .submitThresholdProof.estimateGas(
        orderId,
        proof.pA,
        proof.pB,
        proof.pC,
        proof.pubSignals,
      );

    await expect(
      settlement.connect(supplier).submitThresholdProof(
        orderId,
        proof.pA,
        proof.pB,
        proof.pC,
        proof.pubSignals,
        { gasLimit: estimate / 2n },
      ),
    ).to.be.reverted;
    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Created);

    await settlement.connect(supplier).submitThresholdProof(
      orderId,
      proof.pA,
      proof.pB,
      proof.pC,
      proof.pubSignals,
      { gasLimit: estimate },
    );
    expect(Number((await settlement.orders(orderId)).status)).to.equal(STATUS.Fulfilled);
  });
});
