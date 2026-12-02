#!/usr/bin/env node
/*
 * Converts measured gas into illustrative fiat costs.
 *
 * Gas prices and ETH/USD are INPUTS, not observed market data. The formula is:
 *   cost_usd = gasUsed * gasPriceGwei * 1e-9 * ethUsd
 *
 * Usage:
 *   node scripts/fiat-cost.js
 *   node scripts/fiat-cost.js --gas-price-gwei=12 --eth-usd=2500
 *
 * Outputs:
 *   logs/fiat-cost.json
 *   logs/fiat-cost.log
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const INPUT = path.join(ROOT, 'logs', 'measurements.json');
const LOG = path.join(ROOT, 'logs', 'fiat-cost.log');
const JSON_OUT = path.join(ROOT, 'logs', 'fiat-cost.json');

function arg(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const gasPriceGwei = Number(arg('gas-price-gwei', '30'));
const ethUsd = Number(arg('eth-usd', '3000'));

if (!Number.isFinite(gasPriceGwei) || gasPriceGwei < 0) {
  console.error('invalid --gas-price-gwei');
  process.exit(1);
}
if (!Number.isFinite(ethUsd) || ethUsd < 0) {
  console.error('invalid --eth-usd');
  process.exit(1);
}
if (!fs.existsSync(INPUT)) {
  console.error(`missing ${INPUT}; run: npm run measure`);
  process.exit(1);
}

const m = JSON.parse(fs.readFileSync(INPUT, 'utf8'));
const gweiToUsd = (gas) => (Number(gas) * gasPriceGwei * 1e-9 * ethUsd);

const rows = [];
function add(label, gas, note) {
  if (gas === null || gas === undefined) {
    rows.push({ label, gas: null, usd: null, note: note || 'NOT MEASURED' });
    return;
  }
  rows.push({
    label,
    gas: Number(gas),
    usd: Math.round(gweiToUsd(gas) * 1e6) / 1e6,
    note: note || '',
  });
}

add('verifier deployment', m.deployments.verifier.gasUsed, 'one-time');
add('settlement deployment', m.deployments.settlement.gasUsed, 'one-time');
add('verifier call (measurement harness)', m.verifierCall.gasUsed, 'excludes settlement logic');
add('createOrder (median)', m.orders.createGas.median, `n=${m.orders.createGas.n}`);
add('submitThresholdProof valid (median)', m.proofs.submitValidGas.median, `n=${m.proofs.submitValidGas.n}`);
add('submitThresholdProof valid (min)', m.proofs.submitValidGas.min, '');
add('submitThresholdProof valid (max)', m.proofs.submitValidGas.max, '');
add('failed proof revert (well-formed)', m.failedProof.gasUsed, m.failedProof.error || '');
add('failed proof revert (malformed)', m.malformedProof.gasUsed, m.malformedProof.error || '');
add('cancelOrder / forfeit deposit', m.cancelForfeit.gasUsed, '');
add('refundExpired', m.refundExpired.gasUsed, '');
add(
  '100 successful proofs (marginal)',
  m.proofs.submitValidGas.median * 100,
  'excludes deployment and order creation',
);

const result = {
  timestamp: new Date().toISOString(),
  source: 'logs/measurements.json',
  assumptions: {
    gasPriceGwei,
    ethUsd,
    formula: 'gasUsed * gasPriceGwei * 1e-9 * ethUsd',
    note: 'Gas price and ETH/USD are caller-supplied inputs, not observed prices.',
  },
  measurementsMeta: m.meta,
  rows,
};

fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 2) + '\n');

const lines = [];
lines.push('H2Ledger fiat-cost illustration');
lines.push(`timestamp=${result.timestamp}`);
lines.push(`gas_price_gwei=${gasPriceGwei}`);
lines.push(`eth_usd=${ethUsd}`);
lines.push('formula=gasUsed * gasPriceGwei * 1e-9 * ethUsd');
lines.push('warning=gas price and ETH/USD are inputs, not observed market data');
lines.push('');
for (const row of rows) {
  const gas = row.gas === null ? 'NOT MEASURED' : row.gas.toLocaleString('en-US');
  const usd = row.usd === null ? 'NOT MEASURED' : `$${row.usd.toFixed(6)}`;
  lines.push(`${row.label}: gas=${gas} usd=${usd}${row.note ? ` (${row.note})` : ''}`);
}
lines.push('');
lines.push(`json=${JSON_OUT}`);
lines.push(`log=${LOG}`);
const text = lines.join('\n') + '\n';
fs.writeFileSync(LOG, text);
process.stdout.write(text);
