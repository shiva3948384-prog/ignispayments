// BatchPayoutRouter — PROPOSED contract tests. Run with `npm test` in this folder.
const { ethers } = require("hardhat");
const assert = require("assert");

const BATCH_TYPES = {
  BatchAuth: [
    { name: "batchId", type: "bytes32" },
    { name: "merchant", type: "address" },
    { name: "token", type: "address" },
    { name: "recipientsHash", type: "bytes32" },
    { name: "totalPrincipal", type: "uint256" },
    { name: "feePerRecipient", type: "uint256" },
    { name: "validUntil", type: "uint256" },
  ],
};

async function domain(verifyingContract) {
  const { chainId } = await ethers.provider.getNetwork();
  return { name: "IgnisPayments", version: "1", chainId, verifyingContract };
}

function recipientsHash(recipients, amounts) {
  const coder = ethers.AbiCoder.defaultAbiCoder();
  return ethers.keccak256(coder.encode(["address[]", "uint256[]"], [recipients, amounts]));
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

describe("BatchPayoutRouter", () => {
  let owner, admin, merchant, relayer, r1, r2, stranger;
  let router, token;

  beforeEach(async () => {
    [owner, admin, merchant, relayer, r1, r2, stranger] = await ethers.getSigners();
    const R = await ethers.getContractFactory("BatchPayoutRouter");
    router = await R.deploy(admin.address, owner.address);
    const T = await ethers.getContractFactory("MockERC20");
    token = await T.deploy("Tether", "USDT");
  });

  it("has the expected defaults", async () => {
    assert.equal(await router.adminFeeWallet(), admin.address);
    assert.equal(await router.MAX_RECIPIENTS(), 500n);
    assert.equal(await router.isRelayer(relayer.address), false);
  });

  it("pays many ERC-20 recipients and routes the flat fee (self mode)", async () => {
    await token.mint(owner.address, 10_000n);
    await token.connect(owner).approve(router.target, 10_000n);
    const recipients = [r1.address, r2.address];
    const amounts = [1_000n, 2_000n];
    const tx = await router.connect(owner).payoutERC20(token.target, recipients, amounts, 10n);
    const rc = await tx.wait();
    assert.equal(await token.balanceOf(r1.address), 1_000n);
    assert.equal(await token.balanceOf(r2.address), 2_000n);
    assert.equal(await token.balanceOf(admin.address), 20n);
    assert.equal(await token.balanceOf(router.target), 0n);
    const ev = findEvent(router, rc, "BatchPayoutExecuted");
    assert.equal(ev.args.recipientCount, 2n);
    assert.equal(ev.args.totalPrincipal, 3_000n);
    assert.equal(ev.args.totalGatewayFee, 20n);
    assert.equal(ev.args.relayer, owner.address);
  });

  it("pays native recipients, requiring exact funding", async () => {
    const recipients = [r1.address, r2.address];
    const amounts = [1_000n, 2_000n];
    const beforeR1 = await ethers.provider.getBalance(r1.address);
    const beforeA = await ethers.provider.getBalance(admin.address);
    // 3000 principal + 5 * 2 fee = 3010
    await router.connect(owner).payoutNative(recipients, amounts, 5n, { value: 3_010n });
    assert.equal((await ethers.provider.getBalance(r1.address)) - beforeR1, 1_000n);
    assert.equal((await ethers.provider.getBalance(admin.address)) - beforeA, 10n);
    await assert.rejects(async () => {
      await router.connect(owner).payoutNative(recipients, amounts, 5n, { value: 1n });
    });
  });

  it("lets an authorized relayer execute a merchant-signed batch", async () => {
    await router.connect(owner).setRelayer(relayer.address, true);
    await token.mint(merchant.address, 10_000n);
    await token.connect(merchant).approve(router.target, 10_000n);

    const recipients = [r1.address, r2.address];
    const amounts = [1_000n, 2_000n];
    const batchId = ethers.id("batch-1");
    const validUntil = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const sig = await merchant.signTypedData(await domain(router.target), BATCH_TYPES, {
      batchId,
      merchant: merchant.address,
      token: token.target,
      recipientsHash: recipientsHash(recipients, amounts),
      totalPrincipal: 3_000n,
      feePerRecipient: 10n,
      validUntil,
    });
    await router.connect(relayer).payoutERC20ByRelayer(
      { batchId, merchant: merchant.address, token: token.target, feePerRecipient: 10n, validUntil },
      recipients,
      amounts,
      sig,
    );
    assert.equal(await token.balanceOf(r1.address), 1_000n);
    assert.equal(await token.balanceOf(r2.address), 2_000n);
    assert.equal(await token.balanceOf(admin.address), 20n);

    // Replay is rejected.
    await assert.rejects(async () => {
      await router.connect(relayer).payoutERC20ByRelayer(
        { batchId, merchant: merchant.address, token: token.target, feePerRecipient: 10n, validUntil },
        recipients,
        amounts,
        sig,
      );
    });
  });

  it("rejects a non-relayer and a forged signature", async () => {
    await token.mint(merchant.address, 10_000n);
    await token.connect(merchant).approve(router.target, 10_000n);
    const recipients = [r1.address];
    const amounts = [1_000n];
    const batchId = ethers.id("batch-2");
    const validUntil = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const goodSig = await merchant.signTypedData(await domain(router.target), BATCH_TYPES, {
      batchId, merchant: merchant.address, token: token.target,
      recipientsHash: recipientsHash(recipients, amounts), totalPrincipal: 1_000n, feePerRecipient: 5n, validUntil,
    });
    const batch = { batchId, merchant: merchant.address, token: token.target, feePerRecipient: 5n, validUntil };

    // Not a relayer.
    await assert.rejects(async () => {
      await router.connect(stranger).payoutERC20ByRelayer(batch, recipients, amounts, goodSig);
    });

    // Is a relayer, but signature is from the wrong key.
    await router.connect(owner).setRelayer(relayer.address, true);
    const forged = await stranger.signTypedData(await domain(router.target), BATCH_TYPES, {
      batchId, merchant: merchant.address, token: token.target,
      recipientsHash: recipientsHash(recipients, amounts), totalPrincipal: 1_000n, feePerRecipient: 5n, validUntil,
    });
    await assert.rejects(async () => {
      await router.connect(relayer).payoutERC20ByRelayer(batch, recipients, amounts, forged);
    });
  });

  it("validates array shapes and size", async () => {
    const one = [r1.address];
    const two = [r1.address, r2.address];
    await assert.rejects(async () => router.connect(owner).payoutERC20(token.target, [], [], 0n));
    await assert.rejects(async () => router.connect(owner).payoutERC20(token.target, two, one, 0n));
    const many = Array.from({ length: 501 }, () => r1.address);
    const manyAmounts = Array.from({ length: 501 }, () => 1n);
    await assert.rejects(async () => router.connect(owner).payoutERC20(token.target, many, manyAmounts, 0n));
  });

  it("rescues tokens (owner only)", async () => {
    await token.mint(router.target, 500n);
    await assert.rejects(async () => router.connect(stranger).rescueToken(token.target, stranger.address));
    await router.connect(owner).rescueToken(token.target, owner.address);
    assert.equal(await token.balanceOf(owner.address), 500n);
  });

  it("can be paused", async () => {
    await router.connect(owner).pause();
    await assert.rejects(async () => router.connect(owner).payoutERC20(token.target, [r1.address], [1n], 0n));
    await router.connect(owner).unpause();
    await token.mint(owner.address, 10n);
    await token.connect(owner).approve(router.target, 10n);
    await router.connect(owner).payoutERC20(token.target, [r1.address], [1n], 0n);
    assert.equal(await token.balanceOf(r1.address), 1n);
  });
});
