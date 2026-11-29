// PaymentFeeSplitter — PROPOSED contract tests. Run with `npm test` in this folder.
const { ethers } = require("hardhat");
const assert = require("assert");

const PAYIN_TYPES = {
  PayInAuth: [
    { name: "invoiceId", type: "bytes32" },
    { name: "merchant", type: "address" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "validUntil", type: "uint256" },
    { name: "freeTier", type: "bool" },
  ],
};

async function domain(verifyingContract) {
  const { chainId } = await ethers.provider.getNetwork();
  return { name: "IgnisPayments", version: "1", chainId, verifyingContract };
}

function findEvent(contract, receipt, name) {
  for (const log of receipt.logs) {
    try {
      const parsed = contract.interface.parseLog(log);
      if (parsed && parsed.name === name) return parsed;
    } catch {
      /* not ours */
    }
  }
  return null;
}

describe("PaymentFeeSplitter", () => {
  let owner, admin, merchant, backendSigner, payer, stranger;
  let split;

  beforeEach(async () => {
    [owner, admin, merchant, backendSigner, payer, stranger] = await ethers.getSigners();
    const F = await ethers.getContractFactory("PaymentFeeSplitter");
    split = await F.deploy(admin.address, backendSigner.address, owner.address);
  });

  it("has the expected defaults", async () => {
    assert.equal(await split.gatewayFeeBps(), 30n);
    assert.equal(await split.MAX_GATEWAY_FEE_BPS(), 100n);
    assert.equal(await split.adminFeeWallet(), admin.address);
    assert.equal(await split.backendSigner(), backendSigner.address);
  });

  it("splits a native payment 99.70 / 0.30 atomically", async () => {
    const amount = 10_000n;
    const beforeM = await ethers.provider.getBalance(merchant.address);
    const beforeA = await ethers.provider.getBalance(admin.address);
    const tx = await split
      .connect(payer)
      .splitNative(ethers.id("inv-1"), merchant.address, 0, false, "0x", { value: amount });
    const rc = await tx.wait();
    assert.equal((await ethers.provider.getBalance(merchant.address)) - beforeM, 9_970n);
    assert.equal((await ethers.provider.getBalance(admin.address)) - beforeA, 30n);
    const ev = findEvent(split, rc, "PaymentSplitExecuted");
    assert.ok(ev, "event emitted");
    assert.equal(ev.args.grossAmount, 10_000n);
    assert.equal(ev.args.merchantAmount, 9_970n);
    assert.equal(ev.args.gatewayFee, 30n);
    assert.equal(ev.args.freeTier, false);
  });

  it("rounds the fee up and leaves no dust", async () => {
    // 33 wei * 30bps = 0.099 -> ceil to 1 wei fee, 32 to merchant.
    const beforeM = await ethers.provider.getBalance(merchant.address);
    await split.connect(payer).splitNative(ethers.id("inv-r"), merchant.address, 0, false, "0x", { value: 33n });
    assert.equal((await ethers.provider.getBalance(merchant.address)) - beforeM, 32n);
  });

  it("splits an ERC-20 payment", async () => {
    const T = await ethers.getContractFactory("MockERC20");
    const token = await T.deploy("Tether", "USDT");
    await token.mint(payer.address, 1_000_000n);
    await token.connect(payer).approve(split.target, 1_000_000n);
    await split
      .connect(payer)
      .splitERC20(token.target, ethers.id("inv-2"), merchant.address, 1_000_000n, 0, false, "0x");
    assert.equal(await token.balanceOf(merchant.address), 997_000n);
    assert.equal(await token.balanceOf(admin.address), 3_000n);
    assert.equal(await token.balanceOf(split.target), 0n);
  });

  it("pays 100% to the merchant for a signed Free Tier payment", async () => {
    const inv = ethers.id("inv-free");
    const amount = 5_000n;
    const validUntil = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const sig = await backendSigner.signTypedData(await domain(split.target), PAYIN_TYPES, {
      invoiceId: inv,
      merchant: merchant.address,
      token: ethers.ZeroAddress,
      amount,
      validUntil,
      freeTier: true,
    });
    const beforeM = await ethers.provider.getBalance(merchant.address);
    const beforeA = await ethers.provider.getBalance(admin.address);
    const tx = await split.connect(payer).splitNative(inv, merchant.address, validUntil, true, sig, { value: amount });
    const rc = await tx.wait();
    assert.equal((await ethers.provider.getBalance(merchant.address)) - beforeM, amount);
    assert.equal((await ethers.provider.getBalance(admin.address)) - beforeA, 0n);
    assert.equal(findEvent(split, rc, "PaymentSplitExecuted").args.freeTier, true);

    // Replay is rejected.
    await assert.rejects(async () => {
      await split.connect(payer).splitNative(inv, merchant.address, validUntil, true, sig, { value: amount });
    });
  });

  it("rejects an expired Free Tier authorization", async () => {
    const inv = ethers.id("inv-exp");
    const amount = 5_000n;
    const validUntil = 1n; // the past
    const sig = await backendSigner.signTypedData(await domain(split.target), PAYIN_TYPES, {
      invoiceId: inv, merchant: merchant.address, token: ethers.ZeroAddress, amount, validUntil, freeTier: true,
    });
    await assert.rejects(async () => {
      await split.connect(payer).splitNative(inv, merchant.address, validUntil, true, sig, { value: amount });
    });
  });

  it("rejects a Free Tier authorization signed by the wrong key", async () => {
    const inv = ethers.id("inv-bad");
    const amount = 5_000n;
    const validUntil = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const sig = await stranger.signTypedData(await domain(split.target), PAYIN_TYPES, {
      invoiceId: inv, merchant: merchant.address, token: ethers.ZeroAddress, amount, validUntil, freeTier: true,
    });
    await assert.rejects(async () => {
      await split.connect(payer).splitNative(inv, merchant.address, validUntil, true, sig, { value: amount });
    });
  });

  it("caps the gateway fee and restricts admin functions to the owner", async () => {
    await assert.rejects(async () => split.connect(owner).setGatewayFeeBps(101));
    await split.connect(owner).setGatewayFeeBps(50);
    assert.equal(await split.gatewayFeeBps(), 50n);
    await assert.rejects(async () => split.connect(stranger).setGatewayFeeBps(10));
    await assert.rejects(async () => split.connect(stranger).setAdminFeeWallet(stranger.address));
    await assert.rejects(async () => split.connect(stranger).pause());
  });

  it("can be paused", async () => {
    await split.connect(owner).pause();
    await assert.rejects(async () => {
      await split.connect(payer).splitNative(ethers.id("inv-p"), merchant.address, 0, false, "0x", { value: 100n });
    });
    await split.connect(owner).unpause();
    await split.connect(payer).splitNative(ethers.id("inv-p2"), merchant.address, 0, false, "0x", { value: 100n });
  });

  it("rescues tokens accidentally sent to it (owner only)", async () => {
    const T = await ethers.getContractFactory("MockERC20");
    const token = await T.deploy("Tether", "USDT");
    await token.mint(split.target, 500n);
    await assert.rejects(async () => split.connect(stranger).rescueToken(token.target, stranger.address));
    await split.connect(owner).rescueToken(token.target, owner.address);
    assert.equal(await token.balanceOf(owner.address), 500n);
  });
});
