#!/usr/bin/env node
/*
 * Prints the exact toolchain and host used for the recorded results.
 * Output is written to logs/environment.log and echoed to stdout.
 */
'use strict';

const { execSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LOG = path.join(ROOT, 'logs', 'environment.log');
fs.mkdirSync(path.dirname(LOG), { recursive: true });

const lines = [];
function add(line = '') {
  lines.push(line);
  process.stdout.write(line + '\n');
}

function pkgVersion(name) {
  try {
    const p = path.join(ROOT, 'node_modules', name, 'package.json');
    return JSON.parse(fs.readFileSync(p, 'utf8')).version;
  } catch {
    return 'NOT INSTALLED';
  }
}

function commandVersion(label, command, args) {
  const r = spawnSync(command, args, { encoding: 'utf8' });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim().split(/\r?\n/)[0];
  add(`${label}: ${r.status === 0 && out ? out : 'NOT RUN / NOT FOUND'}`);
}

add('H2Ledger environment');
add(`timestamp=${new Date().toISOString()}`);
add(`os=${os.type()} ${os.release()} ${os.arch()}`);
add(`platform=${process.platform}`);
add(`cpu=${os.cpus()[0]?.model || 'unknown'}`);
add(`cpu_cores=${os.cpus().length}`);
add(`ram_bytes=${os.totalmem()}`);
add(`node=${process.version}`);
let npmVersion = 'NOT RUN';
try {
  npmVersion = execSync('npm --version', { encoding: 'utf8' }).trim();
} catch {}
add(`npm=${npmVersion}`);
add(`circomlib=${pkgVersion('circomlib')}`);
add(`snarkjs=${pkgVersion('snarkjs')}`);
add(`solc_js=${pkgVersion('solc')}`);
add(`hardhat=${pkgVersion('hardhat')}`);
add(`openzeppelin_contracts=${pkgVersion('@openzeppelin/contracts')}`);
add(`ethers=${pkgVersion('ethers')}`);

commandVersion('git', 'git', ['--version']);
commandVersion('circom', path.join(ROOT, 'tools', 'bin', process.platform === 'win32' ? 'circom.exe' : 'circom'), ['--version']);
commandVersion('slither', 'slither', ['--version']);
commandVersion('circomspect', 'circomspect', ['--version']);
commandVersion('picus', 'picus', ['--help']);

add('');
add('Notes:');
add('- circom is the official iden3 release binary pinned by scripts/install-circom.js.');
add('- slither/circomspect/picus are reported as NOT RUN if the executable is absent.');

fs.writeFileSync(LOG, lines.join('\n') + '\n');
