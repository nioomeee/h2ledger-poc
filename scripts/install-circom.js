#!/usr/bin/env node
/*
 * Downloads the pinned official Circom release binary.
 * The SHA-256 below is for circom-windows-amd64.exe v2.2.3, the binary used
 * for the recorded results. Other platforms are pinned by version, not hash;
 * record their hash locally before citing results.
 */
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');

const VERSION = '2.2.3';
const ROOT = path.resolve(__dirname, '..');
const BIN_DIR = path.join(ROOT, 'tools', 'bin');
const ASSETS = {
  win32: { name: 'circom-windows-amd64.exe', out: 'circom.exe' },
  linux: { name: 'circom-linux-amd64', out: 'circom' },
  darwin: { name: 'circom-macos-amd64', out: 'circom' },
};
const WINDOWS_SHA256 = 'e43f132ee6f0aa79b705beceb59c2a7e6a54d7bdeab917ca34e9fc1951d185e1';

function download(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 10) return reject(new Error('too many redirects'));
    https
      .get(url, { headers: { 'User-Agent': 'h2ledger-poc' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve(download(new URL(res.headers.location, url).toString(), redirects + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      })
      .on('error', reject);
  });
}

async function main() {
  const asset = ASSETS[process.platform];
  if (!asset) throw new Error(`unsupported platform: ${process.platform}`);
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const out = path.join(BIN_DIR, asset.out);
  const url = `https://github.com/iden3/circom/releases/download/v${VERSION}/${asset.name}`;

  if (fs.existsSync(out)) {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
    console.log(`circom already present: ${out}`);
    console.log(`sha256=${hash}`);
    if (process.platform === 'win32' && hash !== WINDOWS_SHA256) {
      throw new Error('existing circom.exe hash does not match the pinned hash');
    }
    return;
  }

  console.log(`downloading ${url}`);
  const bytes = await download(url);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  if (process.platform === 'win32' && hash !== WINDOWS_SHA256) {
    throw new Error(`sha256 mismatch: got ${hash}, expected ${WINDOWS_SHA256}`);
  }
  fs.writeFileSync(out, bytes, { mode: 0o755 });
  console.log(`wrote ${out}`);
  console.log(`sha256=${hash}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
