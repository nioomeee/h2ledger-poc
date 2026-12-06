#!/usr/bin/env node
/*
 * Publish the old-defect reproduction log from build/ into the tracked tree.
 *
 * `npm run test:old` writes build/old/old-defects.log and leaves tracked files
 * alone. This script is the only supported way to refresh logs/old-defects.log,
 * so a test run cannot silently change committed evidence.
 *
 * Usage:
 *   npm run test:old:publish
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'build', 'old', 'old-defects.log');
const TARGET = path.join(ROOT, 'logs', 'old-defects.log');

if (!fs.existsSync(SOURCE)) {
  console.error(`missing ${SOURCE}; run npm run test:old first`);
  process.exit(1);
}

fs.copyFileSync(SOURCE, TARGET);
const bytes = fs.statSync(TARGET).size;
console.log(`published ${path.relative(ROOT, SOURCE)} -> ${path.relative(ROOT, TARGET)} (${bytes} bytes)`);
