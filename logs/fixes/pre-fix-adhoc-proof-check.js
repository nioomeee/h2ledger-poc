const fs = require('node:fs');
const path = require('node:path');
const ROOT = 'C:\\Users\\nioom\\h2ledger-poc';
const WASM = path.join(ROOT, 'build', 'circuit', 'ThresholdProof_js', 'ThresholdProof.wasm');
const ZKEY = path.join(ROOT, 'build', 'ceremony', 'ThresholdProof_0003.zkey');
const VKEY = path.join(ROOT, 'keys', 'verification_key.json');
const snarkjs = require('snarkjs');

async function test() {
  const testCases = [
    { name: 'a=t-1', actual: 2999, threshold: 3000 },
    { name: 'a=t', actual: 3000, threshold: 3000 },
    { name: 'a=t+1', actual: 3001, threshold: 3000 },
  ];
  
  for (const tc of testCases) {
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      { actualAmount: tc.actual.toString(), threshold: tc.threshold.toString(), 
        orderId: '1', supplier: '161', chainId: '31337', verifyingContract: '178', registryEpoch: '1' },
      WASM, ZKEY);
    const verified = await snarkjs.groth16.verify(JSON.parse(fs.readFileSync(VKEY, 'utf8')), publicSignals, proof);
    console.log(tc.name + ': actual=' + tc.actual + ' threshold=' + tc.threshold + ' verified=' + verified);
  }
}

test().catch(console.error);
