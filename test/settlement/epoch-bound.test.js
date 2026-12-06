'use strict';

/*
 * F5: registry epoch must stay inside the BN254 scalar field.
 *
 * The snarkjs-generated verifier rejects public signals >= r, so an epoch >= r
 * would make every subsequent proof submission revert ("invalid proof") while
 * setRegistryEpoch only increases, bricking fulfilment for all new orders.
 */

const { expect } = require('chai');
const { ethers } = require('hardhat');
const { deployFixture, latestTimestamp, createOrder, proofForOrder } = require('./helpers');

// BN254 / BN128 scalar field modulus r (matches `r` in contracts/Verifier.sol).
const SNARK_SCALAR_FIELD =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

async function deployWithEpoch(epoch) {
  const [, , , , treasury] = await ethers.getSigners();
  const Token = await ethers.getContractFactory('MockERC20');
  const token = await Token.deploy('H2 USD', 'H2USD');
  await token.waitForDeployment();
  const Verifier = await ethers.getContractFactory('Groth16Verifier');
  const verifier = await Verifier.deploy();
  await verifier.waitForDeployment();
  const Settlement = await ethers.getContractFactory('H2LedgerSettlement');
  const settlement = await Settlement.deploy(
    await token.getAddress(),
    await verifier.getAddress(),
    treasury.address,
    ethers.parseEther('1'),
    epoch,
  );
  await settlement.waitForDeployment();
  return settlement;
}

describe('F5: registry epoch bound (epoch < SNARK_SCALAR_FIELD)', function () {
  describe('constructor', function () {
    it('accepts epoch = r - 1', async function () {
      const settlement = await deployWithEpoch(SNARK_SCALAR_FIELD - 1n);
      expect(await settlement.registryEpoch()).to.equal(SNARK_SCALAR_FIELD - 1n);
    });

    it('rejects epoch = r', async function () {
      await expect(deployWithEpoch(SNARK_SCALAR_FIELD)).to.be.revertedWith('epoch out of field');
    });

    it('rejects epoch = r + 1', async function () {
      await expect(deployWithEpoch(SNARK_SCALAR_FIELD + 1n)).to.be.revertedWith(
        'epoch out of field',
      );
    });
  });

  describe('setRegistryEpoch', function () {
    let ctx;

    beforeEach(async function () {
      ctx = await deployFixture();
    });

    it('accepts epoch = r - 1', async function () {
      await expect(ctx.settlement.setRegistryEpoch(SNARK_SCALAR_FIELD - 1n))
        .to.emit(ctx.settlement, 'RegistryEpochUpdated')
        .withArgs(1n, SNARK_SCALAR_FIELD - 1n);
    });

    it('rejects epoch = r', async function () {
      await expect(ctx.settlement.setRegistryEpoch(SNARK_SCALAR_FIELD)).to.be.revertedWith(
        'epoch out of field',
      );
    });

    it('rejects epoch = r + 1', async function () {
      await expect(ctx.settlement.setRegistryEpoch(SNARK_SCALAR_FIELD + 1n)).to.be.revertedWith(
        'epoch out of field',
      );
    });
  });

  describe('submissions remain possible after a max valid epoch', function () {
    it('a proof verifies at epoch r - 1', async function () {
      const ctx = await deployFixture();
      await ctx.settlement.setRegistryEpoch(SNARK_SCALAR_FIELD - 1n);
      const expiry = (await latestTimestamp()) + 3600n;
      const orderId = await createOrder(
        ctx.settlement,
        ctx.buyer,
        ctx.supplier,
        ethers.parseEther('1'),
        10n,
        expiry,
      );
      const proof = await proofForOrder(ctx.settlement, orderId, 20n);
      await ctx.settlement
        .connect(ctx.supplier)
        .submitThresholdProof(orderId, proof.pA, proof.pB, proof.pC, proof.pubSignals);
      expect(Number((await ctx.settlement.orders(orderId)).status)).to.equal(2);
    });
  });
});
