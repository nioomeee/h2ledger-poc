'use strict';

const { expect } = require('chai');
const { ethers } = require('hardhat');
const {
  deployFixture,
  proofForOrder,
  createOrder,
  latestTimestamp,
} = require('./helpers');

describe('H2LedgerSettlement governance and configuration', function () {
  let ctx;

  beforeEach(async function () {
    ctx = await deployFixture();
  });

  it('restricts configuration to the owner', async function () {
    const { buyer, settlement } = ctx;
    await expect(settlement.connect(buyer).setProbeDeposit(1n)).to.be.reverted;
    await expect(settlement.connect(buyer).setRegistryEpoch(2n)).to.be.reverted;
    await expect(settlement.connect(buyer).setTreasury(buyer.address)).to.be.reverted;
  });

  it('updates the probe deposit for future orders only', async function () {
    const { buyer, supplier, settlement, probeDeposit } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;

    const first = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const newDeposit = ethers.parseEther('2');
    await expect(settlement.setProbeDeposit(newDeposit))
      .to.emit(settlement, 'ProbeDepositUpdated')
      .withArgs(probeDeposit, newDeposit);

    const second = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    expect((await settlement.orders(first)).depositAmount).to.equal(probeDeposit);
    expect((await settlement.orders(second)).depositAmount).to.equal(newDeposit);
  });

  it('rejects a zero probe deposit', async function () {
    const { settlement } = ctx;
    await expect(settlement.setProbeDeposit(0n)).to.be.revertedWith('zero deposit');
  });

  it('advances the registry epoch and invalidates proofs for the old epoch', async function () {
    const { buyer, supplier, settlement } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;
    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const oldProof = await proofForOrder(settlement, orderId, 20n);

    await expect(settlement.setRegistryEpoch(2n))
      .to.emit(settlement, 'RegistryEpochUpdated')
      .withArgs(1n, 2n);

    await expect(
      settlement
        .connect(supplier)
        .submitThresholdProof(orderId, oldProof.pA, oldProof.pB, oldProof.pC, oldProof.pubSignals),
    ).to.be.revertedWith('registry epoch mismatch');

    const newProof = await proofForOrder(settlement, orderId, 20n);
    await settlement
      .connect(supplier)
      .submitThresholdProof(orderId, newProof.pA, newProof.pB, newProof.pC, newProof.pubSignals);
  });

  it('requires the registry epoch to increase monotonically', async function () {
    const { settlement } = ctx;
    await expect(settlement.setRegistryEpoch(1n)).to.be.revertedWith('epoch must increase');
    await expect(settlement.setRegistryEpoch(0n)).to.be.revertedWith('epoch must increase');
  });

  it('routes future forfeited deposits to the updated treasury', async function () {
    const { buyer, supplier, token, settlement, treasury, other } = ctx;
    const expiry = (await latestTimestamp()) + 3600n;
    const orderId = await createOrder(
      settlement,
      buyer,
      supplier,
      ethers.parseEther('1'),
      10n,
      expiry,
    );
    const deposit = (await settlement.orders(orderId)).depositAmount;

    await expect(settlement.setTreasury(other.address))
      .to.emit(settlement, 'TreasuryUpdated')
      .withArgs(treasury.address, other.address);
    await expect(settlement.setTreasury(ethers.ZeroAddress)).to.be.revertedWith('bad treasury');

    const before = await token.balanceOf(other.address);
    await settlement.connect(buyer).cancelOrder(orderId);
    expect(await token.balanceOf(other.address)).to.equal(before + deposit);
  });

  it('validates constructor arguments', async function () {
    const { token, verifier, treasury } = ctx;
    const Settlement = await ethers.getContractFactory('H2LedgerSettlement');
    const tokenAddress = await token.getAddress();
    const verifierAddress = await verifier.getAddress();

    await expect(
      Settlement.deploy(ethers.ZeroAddress, verifierAddress, treasury.address, 1n, 1n),
    ).to.be.revertedWith('zero token');
    await expect(
      Settlement.deploy(tokenAddress, ethers.ZeroAddress, treasury.address, 1n, 1n),
    ).to.be.revertedWith('zero verifier');
    await expect(
      Settlement.deploy(tokenAddress, verifierAddress, ethers.ZeroAddress, 1n, 1n),
    ).to.be.revertedWith('bad treasury');
    await expect(
      Settlement.deploy(tokenAddress, verifierAddress, treasury.address, 0n, 1n),
    ).to.be.revertedWith('zero deposit');
  });
});
