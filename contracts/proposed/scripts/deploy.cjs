// PROPOSED contracts package — deployment scaffold.
//
// This script does NOT deploy anything unless you explicitly confirm. It reads
// addresses from the environment, prints the plan, and only broadcasts when
// `IGNIS_CONFIRM_DEPLOY=DEPLOY` is set. It never contains or prints a private
// key: Hardhat uses whatever signer the network config provides.
//
// Usage (from contracts/proposed, after `npm install`):
//
//   $env:ADMIN_FEE_WALLET="0x..."
//   $env:BACKEND_SIGNER="0x..."
//   $env:CONTRACT_OWNER="0x..."
//   $env:BATCH_ADMIN_FEE_WALLET="0x..."      # optional, defaults to ADMIN_FEE_WALLET
//   $env:IGNIS_CONFIRM_DEPLOY="DEPLOY"        # required to actually broadcast
//   npx hardhat run scripts/deploy.cjs --network <network>
//
// ⚠️  UNaudited contracts. Deploying to a public chain with real funds requires
//     independent review (XR-13) and a testnet rehearsal first.

const { ethers, network } = require("hardhat");

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  if (!ethers.isAddress(v)) throw new Error(`${name} is not a valid address: ${v}`);
  return v;
}

async function main() {
  const adminFeeWallet = required("ADMIN_FEE_WALLET");
  const backendSigner = required("BACKEND_SIGNER");
  const owner = required("CONTRACT_OWNER");
  const batchAdmin = process.env.BATCH_ADMIN_FEE_WALLET || adminFeeWallet;
  if (!ethers.isAddress(batchAdmin)) {
    throw new Error(`BATCH_ADMIN_FEE_WALLET is not a valid address: ${batchAdmin}`);
  }

  const [deployer] = await ethers.getSigners();
  const confirm = process.env.IGNIS_CONFIRM_DEPLOY === "DEPLOY";

  console.log("────────────────────────────────────────────────────────────");
  console.log("IgnisPayments — PROPOSED contract deployment plan");
  console.log("────────────────────────────────────────────────────────────");
  console.log(`network           : ${network.name}`);
  console.log(`deployer          : ${deployer ? deployer.address : "(no signer)"}`);
  console.log(`contract owner    : ${owner}`);
  console.log(`admin fee wallet  : ${adminFeeWallet}`);
  console.log(`batch admin wallet: ${batchAdmin}`);
  console.log(`backend signer    : ${backendSigner}`);
  console.log(`broadcast         : ${confirm ? "YES" : "NO (dry plan)"}`);
  console.log("────────────────────────────────────────────────────────────");

  if (!confirm) {
    console.log("Dry plan only. Re-run with IGNIS_CONFIRM_DEPLOY=DEPLOY to broadcast.");
    return;
  }
  if (!deployer) throw new Error("No signer available for this network.");

  const Splitter = await ethers.getContractFactory("PaymentFeeSplitter");
  const splitter = await Splitter.deploy(adminFeeWallet, backendSigner, owner);
  await splitter.waitForDeployment();
  console.log(`PaymentFeeSplitter : ${await splitter.getAddress()}`);

  const Router = await ethers.getContractFactory("BatchPayoutRouter");
  const router = await Router.deploy(batchAdmin, owner);
  await router.waitForDeployment();
  console.log(`BatchPayoutRouter  : ${await router.getAddress()}`);

  console.log("\nRecord both addresses in the deployment log before use.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});