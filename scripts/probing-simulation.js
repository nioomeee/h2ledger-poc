#!/usr/bin/env node
/*
 * Cost-of-probing simulation.
 *
 * This script does NOT claim to prevent probing. It measures what a buyer pays,
 * in gas and tokens, under three strategies:
 *   - cancel: create an order, cancel before expiry (deposit forfeited)
 *   - expire: create an order, let it expire, refund (deposit returned)
 *   - fulfil: create an order, supplier submits a valid proof (payment released)
 *
 * The interesting case is a micro-payment: paymentAmount = 1 token smallest unit.
 * If the supplier fulfils, the buyer learns one bit (actual >= threshold) for
 * almost no token cost, because the deposit returns to the buyer. This is a
 * documented residual weakness, not a solved problem.
 *
 * Run:
 *   npx hardhat run scripts/probing-simulation.js
 *
 * Outputs:
 *   logs/probing-simulation.json
 *   logs/probing-simulation.log
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const hre = require('hardhat');
const {
  deployFixture,
  proofForOrder,
  advanceTime,
  latestTimestamp,
} = require('../test/settlement/helpers');

const ROOT = path.resolve(__dirname, '..');
const LOG = path.join(ROOT, 'logs', 'probing-simulation.log');
const JSON_OUT = path.join(ROOT, 'logs', 'probing-simulation.json');
const N = 10;

const lines = [];
function log(line = '') {
  lines.push(line);
  process.stdout.write(line + '\n');
}
function flush() {
  fs.writeFileSync(LOG, lines.join('\n') + '\n');
}
function round(n, d = 6) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
function avg(values) {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

async function balances(ctx) {
  const { token, buyer, supplier, treasury, settlement } = ctx;
  return {
    buyer: await token.balanceOf(buyer.address),
    supplier: await token.balanceOf(supplier.address),
    treasury: await token.balanceOf(treasury.address),
    contract: await token.balanceOf(await settlement.getAddress()),
  };
}

function delta(before, after) {
  return {
    buyer: (after.buyer - before.buyer).toString(),
    supplier: (after.supplier - before.supplier).toString(),
    treasury: (after.treasury - before.treasury).toString(),
    contract: (after.contract - before.contract).toString(),
  };
}

async function createOrderMeasured(settlement, buyer, supplier, paymentAmount, threshold, expiry) {
  const tx = await settlement
    .connect(buyer)
    .createOrder(supplier.address, paymentAmount, threshold, expiry);
  const receipt = await tx.wait();
  for (const entry of receipt.logs) {
    try {
      const parsed = settlement.interface.parseLog(entry);
      if (parsed && parsed.name === 'OrderCreated') {
        return { orderId: parsed.args.orderId, gasUsed: Number(receipt.gasUsed) };
      }
    } catch {
      // Not a settlement log.
    }
  }
  throw new Error('OrderCreated event not found');
}

async function runStrategy(ctx, name, count, action) {
  const results = [];
  for (let i = 0; i < count; i++) {
    const before = await balances(ctx);
    const result = await action(i);
    const after = await balances(ctx);
    results.push({
      index: i,
      ...result,
      tokenDelta: delta(before, after),
    });
  }
  return {
    strategy: name,
    count,
    gasUsedTotal: results.reduce((a, r) => a + r.gasUsed, 0),
    gasUsedAverage: round(avg(results.map((r) => r.gasUsed))),
    tokenDeltaTotals: {
      buyer: results.reduce((a, r) => a + BigInt(r.tokenDelta.buyer), 0n).toString(),
      supplier: results.reduce((a, r) => a + BigInt(r.tokenDelta.supplier), 0n).toString(),
      treasury: results.reduce((a, r) => a + BigInt(r.tokenDelta.treasury), 0n).toString(),
      contract: results.reduce((a, r) => a + BigInt(r.tokenDelta.contract), 0n).toString(),
    },
    results,
  };
}

async function main() {
  const ctx = await deployFixture();
  const { buyer, supplier, other, token, settlement, probeDeposit } = ctx;
  const expiry = (await latestTimestamp()) + 3600n;
  const microPayment = 1n;
  const normalPayment = hre.ethers.parseEther('1');

  log('H2Ledger cost-of-probing simulation');
  log(`timestamp=${new Date().toISOString()}`);
  log(`n_per_strategy=${N}`);
  log(`probe_deposit=${probeDeposit}`);
  log(`micro_payment=${microPayment}`);
  log(`normal_payment=${normalPayment}`);
  log('');

  const cancel = await runStrategy(ctx, 'cancel_before_expiry', N, async (i) => {
    const created = await createOrderMeasured(
      settlement,
      buyer,
      supplier,
      normalPayment,
      1000n + BigInt(i),
      expiry,
    );
    const receipt = await settlement
      .connect(buyer)
      .cancelOrder(created.orderId)
      .then((tx) => tx.wait());
    return {
      orderId: created.orderId.toString(),
      paymentAmount: normalPayment.toString(),
      createGasUsed: created.gasUsed,
      actionGasUsed: Number(receipt.gasUsed),
      gasUsed: created.gasUsed + Number(receipt.gasUsed),
      learnedProof: false,
      note: 'deposit forfeited to treasury',
    };
  });

  const expire = await runStrategy(ctx, 'patient_expiry', N, async (i) => {
    const created = await createOrderMeasured(
      settlement,
      buyer,
      supplier,
      normalPayment,
      2000n + BigInt(i),
      (await latestTimestamp()) + 5n,
    );
    await advanceTime(10);
    const receipt = await settlement
      .connect(other)
      .refundExpired(created.orderId)
      .then((tx) => tx.wait());
    return {
      orderId: created.orderId.toString(),
      paymentAmount: normalPayment.toString(),
      createGasUsed: created.gasUsed,
      actionGasUsed: Number(receipt.gasUsed),
      gasUsed: created.gasUsed + Number(receipt.gasUsed),
      learnedProof: false,
      note: 'payment and deposit returned; capital was locked until expiry',
    };
  });

  const micro = await runStrategy(ctx, 'fulfil_micro_payment', N, async (i) => {
    const threshold = 3000n + BigInt(i);
    const created = await createOrderMeasured(
      settlement,
      buyer,
      supplier,
      microPayment,
      threshold,
      expiry,
    );
    const proof = await proofForOrder(settlement, created.orderId, threshold + 1n);
    const receipt = await settlement
      .connect(supplier)
      .submitThresholdProof(created.orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals)
      .then((tx) => tx.wait());
    return {
      orderId: created.orderId.toString(),
      threshold: threshold.toString(),
      paymentAmount: microPayment.toString(),
      createGasUsed: created.gasUsed,
      actionGasUsed: Number(receipt.gasUsed),
      gasUsed: created.gasUsed + Number(receipt.gasUsed),
      learnedProof: true,
      note: 'buyer learns actual >= threshold; supplier receives 1 smallest unit',
    };
  });

  const normal = await runStrategy(ctx, 'fulfil_normal_payment', N, async (i) => {
    const threshold = 4000n + BigInt(i);
    const created = await createOrderMeasured(
      settlement,
      buyer,
      supplier,
      normalPayment,
      threshold,
      expiry,
    );
    const proof = await proofForOrder(settlement, created.orderId, threshold + 1n);
    const receipt = await settlement
      .connect(supplier)
      .submitThresholdProof(created.orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals)
      .then((tx) => tx.wait());
    return {
      orderId: created.orderId.toString(),
      threshold: threshold.toString(),
      paymentAmount: normalPayment.toString(),
      createGasUsed: created.gasUsed,
      actionGasUsed: Number(receipt.gasUsed),
      gasUsed: created.gasUsed + Number(receipt.gasUsed),
      learnedProof: true,
      note: 'buyer learns actual >= threshold and pays a normal payment',
    };
  });

  const strategies = [cancel, expire, micro, normal];
  for (const strategy of strategies) {
    log(`${strategy.strategy}: n=${strategy.count} gas_total=${strategy.gasUsedTotal} gas_avg=${strategy.gasUsedAverage}`);
    log(`  token_delta_totals=${JSON.stringify(strategy.tokenDeltaTotals)}`);
    for (const result of strategy.results) {
      log(`  [${result.index}] ${JSON.stringify(result)}`);
    }
    log('');
  }

  const result = {
    timestamp: new Date().toISOString(),
    meta: {
      nPerStrategy: N,
      probeDeposit: probeDeposit.toString(),
      microPayment: microPayment.toString(),
      normalPayment: normalPayment.toString(),
      chainId: (await hre.ethers.provider.getNetwork()).chainId.toString(),
      hardfork: hre.network.config.hardfork || 'default',
      note: 'Local Hardhat network. Token deltas exclude ETH gas; gas is reported separately.',
    },
    strategies,
    interpretation: {
      cancel: 'Buyer loses the deposit but gets the payment back. This is the only strategy Option A prices directly.',
      expire: 'Buyer gets payment and deposit back. Cost is gas plus capital lockup, not the deposit.',
      fulfilMicro: 'Buyer pays 1 smallest unit to the supplier and learns one comparison bit. The deposit returns. Probing is cheap on success.',
      fulfilNormal: 'Same information, but the payment is economically meaningful.',
      residual: 'Option A prices active cancellation, not patient expiry or micro-payment probing. A minimum payment rule or a separate probe fee would be needed to price those paths; v1 does not implement one.',
    },
  };

  fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2) + '\n');
  log(`json=${JSON_OUT}`);
  log(`log=${LOG}`);
  log('');
  log('RESIDUAL');
  log(result.interpretation.residual);
  flush();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log(`FATAL ${error.stack || error.message}`);
    flush();
    process.exit(1);
  });
