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

// Deterministic 64-bit LCG. This is a randomized test, not a formal invariant proof.
function makeRng(seed) {
  let state = BigInt(seed);
  const mask = (1n << 64n) - 1n;
  return function next(bound) {
    state = (state * 6364136223846793005n + 1442695040888963407n) & mask;
    return Number(state % BigInt(bound));
  };
}

async function openEscrow(settlement, token) {
  const next = await settlement.nextOrderId();
  let sum = 0n;
  for (let id = 1n; id < next; id++) {
    const order = await settlement.orders(id);
    if (Number(order.status) === STATUS.Created) {
      sum += order.paymentAmount + order.depositAmount;
    }
  }
  return { sum, balance: await token.balanceOf(settlement.target) };
}

describe('H2LedgerSettlement escrow conservation (randomized stateful test)', function () {
  it('keeps contract balance equal to the sum of open orders', async function () {
    const ctx = await deployFixture();
    const { buyer, supplier, token, settlement } = ctx;
    const rng = makeRng(0x5eed1234);
    const now = await latestTimestamp();
    const orderIds = [];

    for (let i = 0; i < 6; i++) {
      const payment = ethers.parseEther(String(1 + rng(10)));
      const threshold = BigInt(1 + rng(1000));
      const expiry = now + BigInt(100 + rng(100));
      orderIds.push(await createOrder(settlement, buyer, supplier, payment, threshold, expiry));
    }

    const proofCache = new Map();
    for (let step = 0; step < 30; step++) {
      const orderId = orderIds[rng(orderIds.length)];
      const order = await settlement.orders(orderId);
      if (Number(order.status) !== STATUS.Created) continue;

      const current = await latestTimestamp();
      const action = rng(3);
      if (action === 0 && current < order.expiry) {
        await settlement.connect(buyer).cancelOrder(orderId);
      } else if (action === 1 && current <= order.expiry) {
        let proof = proofCache.get(orderId.toString());
        if (!proof) {
          proof = await proofForOrder(settlement, orderId, order.threshold + 1n);
          proofCache.set(orderId.toString(), proof);
        }
        await settlement
          .connect(supplier)
          .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals);
      } else {
        await advanceTime(10);
      }

      const { sum, balance } = await openEscrow(settlement, token);
      expect(balance).to.equal(sum);
    }

    await advanceTime(1000);
    const next = await settlement.nextOrderId();
    for (let id = 1n; id < next; id++) {
      const order = await settlement.orders(id);
      if (Number(order.status) === STATUS.Created) {
        await settlement.connect(ctx.other).refundExpired(id);
      }
    }

    const { sum, balance } = await openEscrow(settlement, token);
    expect(sum).to.equal(0n);
    expect(balance).to.equal(0n);
  });
});
