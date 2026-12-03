'use strict';

/*
 * F3: expiry boundary consistency.
 *
 * Spec (docs/SPEC.md): an order is live while block.timestamp < expiry and
 * expired when block.timestamp >= expiry. Every boundary case for every
 * function is tested at expiry-1, expiry and expiry+1.
 *
 * The transaction itself must land in the block with the target timestamp, so
 * each test sets the *next block* timestamp immediately before sending the
 * transaction (mining first would push the transaction one block later).
 */

const { expect } = require('chai');
const { ethers } = require('hardhat');
const {
  deployFixture,
  proofForOrder,
  createOrder,
  latestTimestamp,
} = require('./helpers');

const STATUS = { None: 0, Created: 1, Fulfilled: 2, Cancelled: 3, Expired: 4 };

async function setNextTimestamp(t) {
  await ethers.provider.send('evm_setNextBlockTimestamp', [Number(t)]);
}

describe('F3: expiry boundary (live while now < expiry, expired when now >= expiry)', function () {
  let ctx;
  let expiry;
  let orderId;
  let proof;

  beforeEach(async function () {
    ctx = await deployFixture();
    expiry = (await latestTimestamp()) + 1000n;
    orderId = await createOrder(
      ctx.settlement,
      ctx.buyer,
      ctx.supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    proof = await proofForOrder(ctx.settlement, orderId, 20n);
  });

  async function submitAt(t) {
    await setNextTimestamp(t);
    return ctx.settlement
      .connect(ctx.supplier)
      .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals);
  }

  async function cancelAt(t) {
    await setNextTimestamp(t);
    return ctx.settlement.connect(ctx.buyer).cancelOrder(orderId);
  }

  async function refundAt(t) {
    await setNextTimestamp(t);
    return ctx.settlement.connect(ctx.other).refundExpired(orderId);
  }

  describe('at expiry - 1 (live)', function () {
    it('submit succeeds', async function () {
      await submitAt(expiry - 1n);
      expect(Number((await ctx.settlement.orders(orderId)).status)).to.equal(STATUS.Fulfilled);
    });

    it('cancel succeeds', async function () {
      await cancelAt(expiry - 1n);
      expect(Number((await ctx.settlement.orders(orderId)).status)).to.equal(STATUS.Cancelled);
    });

    it('refund reverts with "not expired"', async function () {
      await expect(refundAt(expiry - 1n)).to.be.revertedWith('not expired');
    });
  });

  describe('at expiry (expired)', function () {
    it('submit reverts with "order expired"', async function () {
      await expect(submitAt(expiry)).to.be.revertedWith('order expired');
      expect(Number((await ctx.settlement.orders(orderId)).status)).to.equal(STATUS.Created);
    });

    it('cancel reverts with "expired; use refundExpired"', async function () {
      await expect(cancelAt(expiry)).to.be.revertedWith('expired; use refundExpired');
      expect(Number((await ctx.settlement.orders(orderId)).status)).to.equal(STATUS.Created);
    });

    it('refund succeeds', async function () {
      await expect(refundAt(expiry))
        .to.emit(ctx.settlement, 'OrderExpired')
        .withArgs(orderId, ctx.buyer.address, ethers.parseEther('1'), ctx.probeDeposit);
      expect(Number((await ctx.settlement.orders(orderId)).status)).to.equal(STATUS.Expired);
    });
  });

  describe('at expiry + 1 (expired)', function () {
    it('submit reverts with "order expired"', async function () {
      await expect(submitAt(expiry + 1n)).to.be.revertedWith('order expired');
    });

    it('cancel reverts with "expired; use refundExpired"', async function () {
      await expect(cancelAt(expiry + 1n)).to.be.revertedWith('expired; use refundExpired');
    });

    it('refund succeeds', async function () {
      await expect(refundAt(expiry + 1n)).to.emit(ctx.settlement, 'OrderExpired');
      expect(Number((await ctx.settlement.orders(orderId)).status)).to.equal(STATUS.Expired);
    });
  });
});
