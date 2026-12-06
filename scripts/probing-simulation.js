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
 *   MIN_PAYMENT=<smallest-unit> npx hardhat run scripts/probing-simulation.js
 *
 * Outputs (default run):
 *   logs/probing-simulation.json
 *   logs/probing-simulation.log
 *
 * With MIN_PAYMENT, the contract is NOT changed. The script simulates a rule
 * that forces every fulfilment order to pay at least that amount, and writes to
 * build/f11/ instead of the tracked logs so the default evidence is untouched.
 * Use OUT_BASE=<prefix> to choose another output prefix. The same values are
 * accepted as --min-payment=<units> and --out=<prefix>.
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
let LOG = path.join(ROOT, 'logs', 'probing-simulation.log');
let JSON_OUT = path.join(ROOT, 'logs', 'probing-simulation.json');
const N = 10;

function parseArgs(argv) {
  const opts = { minPayment: null, outBase: null };
  for (const arg of argv) {
    if (arg.startsWith('--min-payment=')) {
      opts.minPayment = BigInt(arg.slice('--min-payment='.length));
    } else if (arg.startsWith('--out=')) {
      opts.outBase = arg.slice('--out='.length);
    }
  }
  if (opts.minPayment === null && process.env.MIN_PAYMENT) {
    opts.minPayment = BigInt(process.env.MIN_PAYMENT);
  }
  if (opts.outBase === null && process.env.OUT_BASE) {
    opts.outBase = process.env.OUT_BASE;
  }
  return opts;
}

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
  const opts = parseArgs(process.argv.slice(2));
  const simulatedMin = opts.minPayment;

  if (opts.outBase) {
    LOG = path.resolve(ROOT, `${opts.outBase}.log`);
    JSON_OUT = path.resolve(ROOT, `${opts.outBase}.json`);
  } else if (simulatedMin !== null) {
    LOG = path.join(ROOT, 'build', 'f11', 'probing-simulation.log');
    JSON_OUT = path.join(ROOT, 'build', 'f11', 'probing-simulation.json');
  }
  fs.mkdirSync(path.dirname(LOG), { recursive: true });

  const ctx = await deployFixture();
  const { buyer, supplier, other, token, settlement, probeDeposit } = ctx;
  const expiry = (await latestTimestamp()) + 3600n;
  const microPayment = 1n;
  const normalPayment = hre.ethers.parseEther('1');
  // Simulation only: no such rule exists in H2LedgerSettlement.
  const effectiveMicro = simulatedMin !== null && simulatedMin > microPayment ? simulatedMin : microPayment;
  const effectiveNormal =
    simulatedMin !== null && simulatedMin > normalPayment ? simulatedMin : normalPayment;

  log('H2Ledger cost-of-probing simulation');
  log(`timestamp=${new Date().toISOString()}`);
  log(`n_per_strategy=${N}`);
  log(`probe_deposit=${probeDeposit}`);
  log(`micro_payment=${microPayment}`);
  log(`normal_payment=${normalPayment}`);
  log(`minimum_payment_simulated=${simulatedMin === null ? 'none' : simulatedMin}`);
  log(`micro_payment_effective=${effectiveMicro}`);
  log(`normal_payment_effective=${effectiveNormal}`);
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

  const microMin =
    simulatedMin === null
      ? null
      : await runStrategy(ctx, 'fulfil_micro_payment_with_minimum', N, async (i) => {
          const threshold = 5000n + BigInt(i);
          const created = await createOrderMeasured(
            settlement,
            buyer,
            supplier,
            effectiveMicro,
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
            paymentAmount: effectiveMicro.toString(),
            createGasUsed: created.gasUsed,
            actionGasUsed: Number(receipt.gasUsed),
            gasUsed: created.gasUsed + Number(receipt.gasUsed),
            learnedProof: true,
            note: 'simulated minimum payment: buyer learns actual >= threshold and pays the simulated minimum',
          };
        });

  const normal = await runStrategy(ctx, 'fulfil_normal_payment', N, async (i) => {
    const threshold = 4000n + BigInt(i);
    const created = await createOrderMeasured(
      settlement,
      buyer,
      supplier,
      effectiveNormal,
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
      paymentAmount: effectiveNormal.toString(),
      createGasUsed: created.gasUsed,
      actionGasUsed: Number(receipt.gasUsed),
      gasUsed: created.gasUsed + Number(receipt.gasUsed),
      learnedProof: true,
      note: 'buyer learns actual >= threshold and pays a normal payment',
    };
  });

  const strategies = [cancel, expire, micro, ...(microMin === null ? [] : [microMin]), normal];
  for (const strategy of strategies) {
    log(`${strategy.strategy}: n=${strategy.count} gas_total=${strategy.gasUsedTotal} gas_avg=${strategy.gasUsedAverage}`);
    log(`  token_delta_totals=${JSON.stringify(strategy.tokenDeltaTotals)}`);
    for (const result of strategy.results) {
      log(`  [${result.index}] ${JSON.stringify(result)}`);
    }
    log('');
  }

  const tokenCostIncrease = simulatedMin === null ? 0n : effectiveMicro - microPayment;
  const gasBefore = micro.gasUsedAverage;
  const gasAfter = microMin === null ? micro.gasUsedAverage : microMin.gasUsedAverage;
  const gasChange = round(gasAfter - gasBefore);
  log('MIN_PAYMENT_SIMULATION');
  log(`applied=${simulatedMin !== null}`);
  log(`contract_changed=false`);
  log(`minimum_payment=${simulatedMin === null ? 'none' : simulatedMin}`);
  log(`micro_probe_token_cost_before=${microPayment}`);
  log(`micro_probe_token_cost_after=${effectiveMicro}`);
  log(`attacker_token_cost_increase_per_successful_probe=${tokenCostIncrease}`);
  log(`micro_probe_gas_avg_before=${gasBefore}`);
  log(`micro_probe_gas_avg_after=${gasAfter}`);
  log(`gas_change_per_probe=${gasChange}`);
  log('');

  const result = {
    timestamp: new Date().toISOString(),
    meta: {
      nPerStrategy: N,
      probeDeposit: probeDeposit.toString(),
      microPayment: microPayment.toString(),
      normalPayment: normalPayment.toString(),
      minimumPaymentSimulated: simulatedMin === null ? null : simulatedMin.toString(),
      microPaymentEffective: effectiveMicro.toString(),
      normalPaymentEffective: effectiveNormal.toString(),
      chainId: (await hre.ethers.provider.getNetwork()).chainId.toString(),
      hardfork: hre.network.config.hardfork || 'default',
      note: 'Local Hardhat network. Token deltas exclude ETH gas; gas is reported separately.',
    },
    strategies,
    minPaymentSimulation: {
      applied: simulatedMin !== null,
      contractChanged: false,
      minimumPayment: simulatedMin === null ? null : simulatedMin.toString(),
      microProbeTokenCostBefore: microPayment.toString(),
      microProbeTokenCostAfter: effectiveMicro.toString(),
      attackerTokenCostIncreasePerSuccessfulProbe: tokenCostIncrease.toString(),
      microProbeGasAvgBefore: gasBefore,
      microProbeGasAvgAfter: gasAfter,
      gasChangePerProbe: gasChange,
      note: 'Simulation only. H2LedgerSettlement has no minimum-payment rule and was not modified.',
    },
    interpretation: {
      cancel: 'Buyer loses the deposit but gets the payment back. This is the only strategy Option A prices directly.',
      expire: 'Buyer gets payment and deposit back. Cost is gas plus capital lockup, not the deposit.',
      fulfilMicro:
        simulatedMin === null
          ? 'Buyer pays 1 smallest unit to the supplier and learns one comparison bit. The deposit returns. Probing is cheap on success.'
          : 'With a simulated minimum payment, the buyer pays the minimum instead of 1 smallest unit and learns one comparison bit. The deposit still returns.',
      fulfilNormal: 'Same information, but the payment is economically meaningful.',
      minPayment:
        simulatedMin === null
          ? 'No minimum payment was simulated. The contract has no such rule.'
          : 'Simulated only. A minimum payment raises the buyer token cost per successful probe; it does not change gas and the contract was not modified.',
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
