#!/usr/bin/env node
/*
 * F7: a figure written in a document must come from a committed log.
 *
 * Three independent checks, all of which must pass:
 *
 *   1. CANONICAL  Every headline figure that the documents quote is read back
 *                 out of the logs at run time and required to appear, spelled
 *                 exactly as the log spells it, in the document that cites it.
 *                 Nothing here is a hardcoded number; the logs are the source.
 *
 *   2. SUPERSEDED A curated list of values that used to be in the documents
 *                 but no longer match any current log. These must not appear
 *                 in README.md or docs/*.md. (CHANGELOG.md is excluded: it
 *                 records what each release contained at the time and is
 *                 sourced from logs/fixes/pre-fix-reproduce-raw-2026-12-02.txt.)
 *
 *   3. ORPHAN     Every thousands-separated, decimal or dollar figure in the
 *                 documents must be found in a committed log, allowing for
 *                 rounding to the precision the document used.
 *
 * Scope limits, stated honestly:
 *   - Plain integers without a thousands separator (198, 256, 480, 62, ...)
 *     are not covered by check 3; they are covered by check 1 where they are
 *     quoted as results.
 *   - Check 3 reads logs/*.log|json|txt and logs/fixes/*.log|txt. The
 *     hand-written reports under logs/fixes/*.md are historical evidence and
 *     are deliberately not treated as a source of current figures.
 *   - This is not a proof that every token in every document is sourced. It is
 *     a guard against the specific class of defect where a document and a log
 *     disagree.
 *
 * Exit 0 when every check passes, 1 otherwise.
 *
 * Usage:
 *   node scripts/check-docs-vs-logs.js
 *   npm run check:docs
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const DOC_FILES = [
  'README.md',
  'CHANGELOG.md',
  'docs/CLAIMS.md',
  'docs/DESIGN.md',
  'docs/LIMITATIONS.md',
  'docs/MEASUREMENTS.md',
  'docs/OLD_DEFECTS.md',
  'docs/SPEC.md',
  'docs/THREAT_MODEL.md',
  'docs/TOOL_FINDINGS.md',
  'tools/README.md',
];

/* Documents that check 2 (superseded values) is applied to. */
const SUPERSEDED_TARGETS = [
  'README.md',
  'docs/CLAIMS.md',
  'docs/LIMITATIONS.md',
  'docs/MEASUREMENTS.md',
  'docs/OLD_DEFECTS.md',
  'docs/THREAT_MODEL.md',
  'docs/TOOL_FINDINGS.md',
  'docs/SPEC.md',
  'docs/DESIGN.md',
];

/*
 * Values that were in the documents before the F7 resync. Each one is a figure
 * that no longer matches the committed logs, so its presence means a document
 * has drifted again. Keep this list short and give a reason for each entry.
 */
const SUPERSEDED = [
  ['445,821', 'superseded by logs/measurements.json deployments.verifier.gasUsed'],
  ['1,502,338', 'superseded by logs/measurements.json deployments.settlement.gasUsed'],
  ['6,022 bytes', 'superseded by logs/measurements.json deployments.settlement.bytecodeBytes'],
  ['252,485', 'superseded by logs/measurements.json verifierCall.gasUsed'],
  ['184,244', 'superseded by logs/measurements.json orders.createGas.median'],
  ['184,232', 'superseded by logs/measurements.json orders.createGas.min'],
  ['297,825', 'superseded by logs/measurements.json proofs.submitValidGas.median'],
  ['297,789', 'superseded by logs/measurements.json proofs.submitValidGas.min'],
  ['314,925', 'superseded by logs/measurements.json proofs.submitValidGas.max'],
  ['264,941', 'superseded by logs/measurements.json failedProof.gasUsed'],
  ['2,909,311', 'superseded by logs/measurements.json malformedProof.gasUsed'],
  ['86,018', 'superseded by logs/measurements.json cancelForfeit.gasUsed'],
  ['56,065', 'superseded by logs/measurements.json refundExpired.gasUsed'],
  ['250,060', 'superseded by logs/probing-simulation.log cancel_before_expiry gas_avg'],
  ['235,497', 'superseded by logs/probing-simulation.log patient_expiry gas_avg'],
  ['481,993.4', 'superseded by logs/probing-simulation.log fulfil_micro_payment gas_avg'],
  ['482,055.8', 'superseded by logs/probing-simulation.log fulfil_normal_payment gas_avg'],
  ['9.565 ms', 'superseded by logs/measurements.json proofs.witnessMs.median'],
  ['32.067 ms', 'superseded by logs/measurements.json proofs.proveMs.median'],
  ['7.743 ms', 'superseded by logs/measurements.json proofs.verifyMs.median'],
  ['$40.123890', 'superseded by logs/fiat-cost.log'],
  ['$135.210420', 'superseded by logs/fiat-cost.log'],
  ['$135.21', 'superseded by logs/fiat-cost.log settlement deployment'],
  ['$22.723650', 'superseded by logs/fiat-cost.log'],
  ['$16.581960', 'superseded by logs/fiat-cost.log'],
  ['$26.804250', 'superseded by logs/fiat-cost.log'],
  ['$26.801010', 'superseded by logs/fiat-cost.log'],
  ['$28.343250', 'superseded by logs/fiat-cost.log'],
  ['$23.844690', 'superseded by logs/fiat-cost.log'],
  ['$261.837990', 'superseded by logs/fiat-cost.log'],
  ['$7.741620', 'superseded by logs/fiat-cost.log'],
  ['$5.045850', 'superseded by logs/fiat-cost.log'],
  ['$2,680.425000', 'superseded by logs/fiat-cost.log'],
  ['29,782,500', 'superseded by logs/fiat-cost.log 100-proof total'],
  ['13 circuit tests', 'superseded by logs/tests.log'],
  ['27 Hardhat tests', 'superseded by logs/tests.log'],
];

/*
 * Figures that appear in documents but are not top-level measurements:
 * - Two-run timing spread (31.556/6.966/9.408) is documented as host/run-dependent
 *   per the F7 design change; these appear in F2 green reproduce log.
 * - Section numbers in SPEC.md (4.1–4.9) are structural, not measurements.
 * - Decimal constants and EVM values in DESIGN.md.
 */
const ORPHAN_ALLOW = [
  ['21,000', 'EVM intrinsic gas per transaction (docs/DESIGN.md), not a measurement'],
  ['2,850,000', 'the old README claim, quoted as history (docs/OLD_DEFECTS.md, docs/MEASUREMENTS.md, docs/LIMITATIONS.md, CHANGELOG.md)'],
  ['289,096', 'the old README claim, quoted as history'],
  ['193', 'circuit shape quoted without a thousands separator'],
  ['0.87', 'the old README claim "~$0.87", quoted as history'],
  ['16.9', 'RAM in GB, prose rendering of 16,873,545,728 bytes'],
  // Two-run timing spread documented as host/run-dependent in F7 design
  ['31.556', 'Groth16 proving median, second run (logs/fixes/F2-green-reproduce.log)'],
  ['6.966', 'off-chain verification median, second run (logs/fixes/F2-green-reproduce.log)'],
  ['9.408', 'witness generation median, second run (logs/fixes/F2-green-reproduce.log)'],
  // First-run gas values shown in the run-to-run comparison transition row
  ['264,801', 'failed proof well-formed gas, first run (logs/fixes/F2-green-reproduce.log)'],
  ['2,909,307', 'malformed proof gas, first run (logs/fixes/F2-green-reproduce.log)'],
  // SPEC.md section numbers
  ['4.1', 'SPEC.md section heading'],
  ['4.2', 'SPEC.md section heading'],
  ['4.4', 'SPEC.md section heading'],
  ['4.5', 'SPEC.md section heading'],
  ['4.6', 'SPEC.md section heading'],
  ['4.7', 'SPEC.md section heading'],
  ['4.8', 'SPEC.md section heading'],
  ['4.9', 'SPEC.md section heading'],
];

function read(rel) {
  // For files under logs/, use the UTF-16-aware decoder so that logs
  // produced by PowerShell (UTF-16LE) or carrying a BOM are decoded correctly.
  // For everything else (markdown, spec, design files) use plain utf8.
  if (/\blogs\//i.test(rel)) return readLog(rel);
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

/*
 * Committed logs are not all the same encoding: several were produced by
 * PowerShell redirection and are UTF-16LE, others carry a UTF-8 BOM. Read them
 * by BOM so the numbers inside every log are actually visible here; ripgrep
 * auto-detects this, `Buffer.toString('utf8')` does not.
 */
function readLog(rel) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  const stripBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    if (buf.length % 2 !== 0) return stripBom(buf.toString('utf8'));
    const swapped = Buffer.from(buf);
    swapped.swap16();
    return stripBom(swapped.toString('utf16le'));
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return stripBom(buf.toString('utf16le'));
  }
  return stripBom(buf.toString('utf8'));
}

/* Thousands-separated integer or decimal: 1,234 / 1,234.5 */
const RE_THOUSANDS = /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g;
/* Plain decimal that is not part of a version string or a thousands group */
const RE_PLAIN_DEC = /(?<![\d.,])\d+\.\d+(?![\d.])/g;
/* Dollar amount */
const RE_USD = /\$\d[\d,]*(?:\.\d+)?/g;
/* Plain integer, used only when reading logs */
const RE_PLAIN_INT = /(?<![\d.,])\d+(?![\d.])/g;

function unique(matches) {
  return [...new Set(matches.filter((m) => m !== undefined && m !== null && m !== ''))];
}

function docNumbers(text) {
  const out = [];
  for (const m of text.match(RE_THOUSANDS) ?? []) out.push({ raw: m, value: Number(m.replace(/,/g, '')) });
  for (const m of text.match(RE_PLAIN_DEC) ?? []) out.push({ raw: m, value: Number(m) });
  for (const m of text.match(RE_USD) ?? []) out.push({ raw: m, value: Number(m.slice(1).replace(/,/g, '')) });
  return out;
}

function logNumbers(text) {
  const values = [];
  const push = (raw) => {
    const cleaned = raw.startsWith('$') ? raw.slice(1).replace(/,/g, '') : raw.replace(/,/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) values.push(n);
  };
  for (const m of text.match(RE_THOUSANDS) ?? []) push(m);
  for (const m of text.match(RE_PLAIN_DEC) ?? []) push(m);
  for (const m of text.match(RE_PLAIN_INT) ?? []) push(m);
  for (const m of text.match(RE_USD) ?? []) push(m);
  return values;
}

function fmtInt(n) {
  return Number(n).toLocaleString('en-US');
}

function fmtMs(n) {
  return `${n} ms`;
}

function round2(n) {
  return Number(n).toFixed(2);
}

/* ------------------------------------------------------------------ logs -- */

function collectLogFiles() {
  const files = [];
  const top = path.join(ROOT, 'logs');
  for (const name of fs.readdirSync(top)) {
    if (/\.(log|json|txt)$/.test(name)) files.push(path.join('logs', name));
  }
  const fixes = path.join(top, 'fixes');
  if (fs.existsSync(fixes)) {
    for (const name of fs.readdirSync(fixes)) {
      if (/\.(log|txt)$/.test(name)) files.push(path.join('logs', 'fixes', name));
    }
  }
  return files.sort();
}

function parseR1cs(text) {
  const get = (label) => {
    const m = text.match(new RegExp(`# of ${label}:\\s*(\\d+)`));
    return m ? Number(m[1]) : null;
  };
  return {
    wires: get('Wires'),
    constraints: get('Constraints'),
    publicInputs: get('Public Inputs'),
    outputs: get('Outputs'),
  };
}

function parseTests(text) {
  const circuit = text.match(/(?:^|\s)tests\s+(\d+)/m);
  const hardhat = text.match(/(\d+)\s+passing\b/);
  return {
    circuit: circuit ? Number(circuit[1]) : null,
    hardhat: hardhat ? Number(hardhat[1]) : null,
  };
}

function parseFiat(text) {
  const rows = [];
  const re = /^(.*?):\s*gas=([\d,]+)\s+usd=\$([\d.]+)/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    rows.push({ label: m[1].trim(), gas: Number(m[2].replace(/,/g, '')), usd: m[3] });
  }
  return rows;
}

function parseProbing(text) {
  const rows = [];
  const re = /^([a-z_]+):\s*n=\d+\s+gas_total=\d+\s+gas_avg=([\d.]+)/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    rows.push({ strategy: m[1], gasAvg: m[2] });
  }
  return rows;
}

/* ------------------------------------------------------- canonical checks -- */

function buildCanonical() {
  const checks = [];
  const add = (doc, label, str) => checks.push({ doc, label, str });

  const m = JSON.parse(read('logs/measurements.json'));
  const r1cs = parseR1cs(read('logs/r1cs-info.log'));
  const tests = parseTests(read('logs/tests.log'));
  const fiat = parseFiat(read('logs/fiat-cost.log'));
  const probing = parseProbing(read('logs/probing-simulation.log'));

  const fiatBy = (label) => {
    const row = fiat.find((r) => r.label.startsWith(label));
    if (!row) throw new Error(`logs/fiat-cost.log has no row starting with ${JSON.stringify(label)}`);
    return row;
  };
  const probeBy = (strategy) => {
    const row = probing.find((r) => r.strategy === strategy);
    if (!row) throw new Error(`logs/probing-simulation.log has no strategy ${strategy}`);
    return row;
  };

  const vDeploy = fmtInt(m.deployments.verifier.gasUsed);
  const sDeploy = fmtInt(m.deployments.settlement.gasUsed);
  const sBytes = fmtInt(m.deployments.settlement.bytecodeBytes);
  const vCall = fmtInt(m.verifierCall.gasUsed);
  const create = fmtInt(m.orders.createGas.median);
  const submit = fmtInt(m.proofs.submitValidGas.median);
  const submitMin = fmtInt(m.proofs.submitValidGas.min);
  const submitMax = fmtInt(m.proofs.submitValidGas.max);
  const submitMean = (Math.round(m.proofs.submitValidGas.mean * 10) / 10)
    .toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const failed = fmtInt(m.failedProof.gasUsed);
  const malformed = fmtInt(m.malformedProof.gasUsed);
  const cancel = fmtInt(m.cancelForfeit.gasUsed);
  const refund = fmtInt(m.refundExpired.gasUsed);
  const witness = fmtMs(m.proofs.witnessMs.median);
  const prove = fmtMs(m.proofs.proveMs.median);
  const verify = fmtMs(m.proofs.verifyMs.median);
  const calldata = fmtInt(m.proofs.proofCalldataBytes);
  const canonical = fmtInt(m.proofs.proofCanonicalBytes);
  const total = tests.circuit + tests.hardhat;

  // README.md ------------------------------------------------------------
  add('README.md', 'constraints', String(r1cs.constraints));
  add('README.md', 'wires', String(r1cs.wires));
  add('README.md', 'verifier deployment gas', vDeploy);
  add('README.md', 'settlement deployment gas', sDeploy);
  add('README.md', 'verifier call gas', vCall);
  add('README.md', 'createOrder median gas', create);
  add('README.md', 'valid submit median gas', submit);
  add('README.md', 'valid submit min gas', submitMin);
  add('README.md', 'valid submit max gas', submitMax);
  add('README.md', 'valid submit mean gas', submitMean);
  add('README.md', 'failed proof gas', failed);
  add('README.md', 'malformed proof gas', malformed);
  add('README.md', 'cancel gas', cancel);
  add('README.md', 'refund gas', refund);
  add('README.md', 'witness median', witness);
  add('README.md', 'proving median', prove);
  add('README.md', 'verification median', verify);
  add('README.md', 'calldata bytes', calldata);
  add('README.md', 'canonical proof bytes', canonical);
  add('README.md', 'settlement deployment fiat', `$${round2(fiatBy('settlement deployment').usd)}`);
  add('README.md', 'verifier call fiat', `$${round2(fiatBy('verifier call').usd)}`);
  add('README.md', 'valid submit median fiat', `$${round2(fiatBy('submitThresholdProof valid (median)').usd)}`);
  add('README.md', 'total test count', `${total} passing`);

  // docs/MEASUREMENTS.md -------------------------------------------------
  const meas = 'docs/MEASUREMENTS.md';
  add(meas, 'tests.log row', `${tests.circuit} circuit tests + ${tests.hardhat} Hardhat tests`);
  add(meas, 'verifier deployment gas', vDeploy);
  add(meas, 'settlement deployment gas', sDeploy);
  add(meas, 'settlement deployed bytecode', `${sBytes} bytes`);
  add(meas, 'verifier call gas', vCall);
  add(meas, 'createOrder min', fmtInt(m.orders.createGas.min));
  add(meas, 'createOrder median', create);
  add(meas, 'createOrder mean', (Math.round(m.orders.createGas.mean * 10) / 10)
    .toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  add(meas, 'createOrder max', fmtInt(m.orders.createGas.max));
  add(meas, 'valid submit min', submitMin);
  add(meas, 'valid submit median', submit);
  add(meas, 'valid submit mean', submitMean);
  add(meas, 'valid submit max', submitMax);
  add(meas, 'failed proof gas', failed);
  add(meas, 'malformed proof gas', malformed);
  add(meas, 'cancel gas', cancel);
  add(meas, 'refund gas', refund);
  add(meas, 'witness min', fmtInt(Math.round(m.proofs.witnessMs.min * 1000) / 1000));
  add(meas, 'witness median', fmtInt(Math.round(m.proofs.witnessMs.median * 1000) / 1000));
  add(meas, 'witness mean', fmtInt(Math.round(m.proofs.witnessMs.mean * 1000) / 1000));
  add(meas, 'witness max', fmtInt(Math.round(m.proofs.witnessMs.max * 1000) / 1000));
  add(meas, 'witness max', fmtInt(Math.round(m.proofs.witnessMs.max * 1000) / 1000));
  add(meas, 'prove min', fmtInt(Math.round(m.proofs.proveMs.min * 1000) / 1000));
  add(meas, 'prove mean', fmtInt(Math.round(m.proofs.proveMs.mean * 1000) / 1000));
  add(meas, 'prove max', fmtInt(Math.round(m.proofs.proveMs.max * 1000) / 1000));
  add(meas, 'verify min', fmtInt(Math.round(m.proofs.verifyMs.min * 1000) / 1000));
  add(meas, 'verify median', verify);
  add(meas, 'verify mean', fmtInt(Math.round(m.proofs.verifyMs.mean * 1000) / 1000));
  add(meas, 'verify max', fmtInt(Math.round(m.proofs.verifyMs.max * 1000) / 1000));
  add(meas, 'calldata bytes', calldata);
  add(meas, 'canonical proof bytes', canonical);
  for (const row of fiat) {
    add(meas, `fiat row "${row.label}"`, `$${row.usd}`);
    add(meas, `fiat row gas "${row.label}"`, fmtInt(row.gas));
  }
  for (const row of probing) {
    add(meas, `probing ${row.strategy} mean gas`, fmtInt(Number(row.gasAvg)));
  }
  add(meas, 'total test count', `${tests.circuit} circuit tests + ${tests.hardhat} Hardhat tests`);

  // docs/CLAIMS.md -------------------------------------------------------
  const claims = 'docs/CLAIMS.md';
  add(claims, 'test counts', `${tests.circuit} circuit tests + ${tests.hardhat} Hardhat tests = ${total}`);
  add(claims, 'verifier deployment gas', vDeploy);
  add(claims, 'settlement deployment gas', sDeploy);
  add(claims, 'valid submit median gas', submit);
  add(claims, 'valid submit min gas', submitMin);
  add(claims, 'valid submit max gas', submitMax);
  add(claims, 'failed proof gas', failed);
  add(claims, 'malformed proof gas', malformed);
  add(claims, 'cancel gas', cancel);
  add(claims, 'refund gas', refund);
  add(claims, 'witness median', witness);
  add(claims, 'proving median', prove);
  add(claims, 'verification median', verify);

  // docs/THREAT_MODEL.md -------------------------------------------------
  const threat = 'docs/THREAT_MODEL.md';
  add(threat, 'cancel probe mean gas', fmtInt(Number(probeBy('cancel_before_expiry').gasAvg)));
  add(threat, 'patient expiry probe mean gas', fmtInt(Number(probeBy('patient_expiry').gasAvg)));
  add(threat, 'micro-payment probe mean gas', fmtInt(Number(probeBy('fulfil_micro_payment').gasAvg)));
  add(threat, 'normal-payment probe mean gas', fmtInt(Number(probeBy('fulfil_normal_payment').gasAvg)));
  add(threat, 'malformed proof gas', malformed);
  add(threat, 'failed proof gas', failed);

  // docs/LIMITATIONS.md --------------------------------------------------
  add('docs/LIMITATIONS.md', 'malformed proof gas', malformed);

  // docs/OLD_DEFECTS.md --------------------------------------------------
  const old = 'docs/OLD_DEFECTS.md';
  add(old, 'constraints', String(r1cs.constraints));
  add(old, 'wires', String(r1cs.wires));
  add(old, 'verifier deployment gas', vDeploy);
  add(old, 'valid submit median gas', submit);
  add(old, 'verification median', verify);
  add(old, 'proving median', prove);

  // docs/TOOL_FINDINGS.md ------------------------------------------------
  add('docs/TOOL_FINDINGS.md', 'test counts',
    `${tests.circuit} circuit tests and ${tests.hardhat} Hardhat tests`);

  return { checks, derived: { r1cs, tests, fiat, probing, m } };
}

/* ------------------------------------------------------------------ main -- */

function main() {
  process.stdout.write('H2Ledger docs-vs-logs check (F7)\n');

  const logFiles = collectLogFiles();
  process.stdout.write(`log_sources=${logFiles.length}\n`);
  const corpus = logFiles.map((rel) => read(rel)).join('\n');
  const logValues = logNumbers(corpus);

  let failures = 0;

  // Check 1: canonical figures -----------------------------------------
  const { checks } = buildCanonical();
  let canonicalFailed = 0;
  const docCache = new Map();
  const docText = (rel) => {
    if (!docCache.has(rel)) docCache.set(rel, exists(rel) ? read(rel) : null);
    return docCache.get(rel);
  };
  for (const c of checks) {
    const text = docText(c.doc);
    if (text === null) {
      process.stdout.write(`CANONICAL FAIL ${c.doc}: file missing\n`);
      canonicalFailed += 1;
      continue;
    }
    if (!text.includes(c.str)) {
      process.stdout.write(`CANONICAL FAIL ${c.doc}: missing ${JSON.stringify(c.str)} (${c.label})\n`);
      canonicalFailed += 1;
    }
  }
  process.stdout.write(`canonical_checks=${checks.length} canonical_failures=${canonicalFailed}\n`);
  failures += canonicalFailed;

  // Check 2: superseded values ------------------------------------------
  let supersededFailed = 0;
  let supersededScanned = 0;
  for (const rel of SUPERSEDED_TARGETS) {
    const text = docText(rel);
    if (text === null) continue;
    for (const [value, reason] of SUPERSEDED) {
      supersededScanned += 1;
      if (text.includes(value)) {
        process.stdout.write(`SUPERSEDED FAIL ${rel}: contains ${JSON.stringify(value)} (${reason})\n`);
        supersededFailed += 1;
      }
    }
  }
  process.stdout.write(`superseded_checks=${supersededScanned} superseded_failures=${supersededFailed}\n`);
  failures += supersededFailed;

  // Check 3: orphan numbers ---------------------------------------------
  let orphanFailed = 0;
  let orphanScanned = 0;
  const allowValues = new Set(ORPHAN_ALLOW.map(([v]) => Number(v.replace(/[$,]/g, ''))));
  for (const rel of DOC_FILES) {
    const text = docText(rel);
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      // Skip fenced code blocks and the quoted old-claim columns.
      if (/^\s*```/.test(line)) return;
      for (const { raw, value } of docNumbers(line)) {
        orphanScanned += 1;
        if (allowValues.has(value)) continue;
        const decimals = (raw.includes('.') && !raw.startsWith('$') ? raw.split('.')[1] : '') || '';
        const tolerance = 0.5 * 10 ** -decimals.length + 1e-9;
        const found = logValues.some((l) => Math.abs(l - value) <= tolerance);
        if (!found) {
          process.stdout.write(
            `ORPHAN FAIL ${rel}:${i + 1}: ${JSON.stringify(raw)} not found in any committed log\n`,
          );
          orphanFailed += 1;
        }
      }
    });
  }
  process.stdout.write(`orphan_checks=${orphanScanned} orphan_failures=${orphanFailed}\n`);
  failures += orphanFailed;

  if (failures > 0) {
    process.stdout.write(`result=FAIL failures=${failures}\n`);
    process.exit(1);
  }
  process.stdout.write('result=PASS\n');
}

main();
