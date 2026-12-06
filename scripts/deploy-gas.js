#!/usr/bin/env node
/*
 * Controlled deployment comparison for H2LedgerSettlement.
 *
 * Deploys, in the same signer/nonce order as scripts/measure.js:
 *   nonce 0: MockERC20
 *   nonce 1: Groth16Verifier
 *   nonce 2: H2LedgerSettlement(token, verifier, treasury, 1e18, 1)
 *
 * Because the signer key and nonce order are fixed, the three addresses are
 * identical at every commit. Constructor calldata and intrinsic transaction
 * cost are therefore identical too, so any gas difference comes from the
 * compiled H2LedgerSettlement code.
 *
 * Run from a checkout of the commit under test:
 *   GAS_LABEL=<commit> npx hardhat run scripts/deploy-gas.js
 */
'use strict';

const hre = require('hardhat');

async function codeSize(address) {
  return (await hre.ethers.provider.getCode(address)).length / 2 - 1;
}

async function deploy(name, args) {
  const factory = await hre.ethers.getContractFactory(name);
  const contract = await factory.deploy(...args);
  const receipt = await contract.deploymentTransaction().wait();
  return { contract, receipt, address: await contract.getAddress() };
}

async function main() {
  const label = process.env.GAS_LABEL || 'HEAD';
  const compiler = hre.config.solidity.compilers[0];
  const [, , , , treasury] = await hre.ethers.getSigners();

  const token = await deploy('MockERC20', ['H2 USD', 'H2USD']);
  const verifier = await deploy('Groth16Verifier', []);
  const settlement = await deploy('H2LedgerSettlement', [
    token.address,
    verifier.address,
    treasury.address,
    hre.ethers.parseEther('1'),
    1n,
  ]);

  console.log(`label=${label}`);
  console.log(`solc=${compiler.version}`);
  console.log(`optimizer=${JSON.stringify(compiler.settings.optimizer)}`);
  console.log(`evmVersion=${compiler.settings.evmVersion}`);
  console.log(`tokenAddress=${token.address}`);
  console.log(`verifierAddress=${verifier.address}`);
  console.log(`settlementAddress=${settlement.address}`);
  console.log(`settlementGasUsed=${settlement.receipt.gasUsed}`);
  console.log(`settlementBytecodeBytes=${await codeSize(settlement.address)}`);
  console.log(`verifierGasUsed=${verifier.receipt.gasUsed}`);
  console.log(`verifierBytecodeBytes=${await codeSize(verifier.address)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
