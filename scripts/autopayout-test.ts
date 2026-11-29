// Auto-swap decision + ABI encoding + withdrawal split (offline).
//
//   npx tsx scripts/autopayout-test.ts

import { bytesToHex } from "@noble/hashes/utils.js";

import {
  decodeUint,
  decodeUintArray,
  encodeErc20Transfer,
  encodeSwapExactEthForTokens,
  functionSelector,
} from "../src/lib/convert/abi";
import { autoConvertDecision } from "../src/lib/convert/decision";
import { splitWithdrawal } from "../src/lib/settlement";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  + ${label}`);
  } else {
    failed++;
    console.log(`  - ${label}${detail ? ` -- ${detail}` : ""}`);
  }
}
function fmt(v: unknown): string {
  return typeof v === "bigint" ? `${v}n` : JSON.stringify(v);
}
function eq(label: string, got: unknown, want: unknown): void {
  check(label, got === want, `got ${fmt(got)} want ${fmt(want)}`);
}

// ---- auto-convert decision -------------------------------------------------
eq(
  "worth it: value above min and buffer covers cost",
  autoConvertDecision({ valueUsd: 5, minUsd: 1, feeBufferUsd: 0.02, costUsd: 0.01 }).action,
  "convert",
);
eq(
  "below the minimum is held",
  autoConvertDecision({ valueUsd: 0.5, minUsd: 1, feeBufferUsd: 0.02, costUsd: 0.01 }).action,
  "hold",
);
eq(
  "buffer smaller than cost is held",
  autoConvertDecision({ valueUsd: 5, minUsd: 1, feeBufferUsd: 0.005, costUsd: 0.01 }).action,
  "hold",
);
eq(
  "zero value is held",
  autoConvertDecision({ valueUsd: 0, minUsd: 1, feeBufferUsd: 1, costUsd: 0.01 }).action,
  "hold",
);
eq(
  "free conversion only needs the minimum",
  autoConvertDecision({ valueUsd: 2, minUsd: 1, feeBufferUsd: 0, costUsd: 0 }).action,
  "convert",
);

// ---- ABI encoding ----------------------------------------------------------
const D18 = "0".repeat(18);

eq(
  "transfer(address,uint256) selector",
  bytesToHex(functionSelector("transfer(address,uint256)")),
  "a9059cbb",
);
eq(
  "ERC-20 transfer encodes to 68 bytes",
  encodeErc20Transfer("0x55d398326f99059ff775485246999027b3197955", 1000n).length,
  68,
);
eq(
  "swapExactETHForTokens encodes to 228 bytes for a 2-token path",
  encodeSwapExactEthForTokens({
    amountOutMin: 1n,
    path: [
      "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c",
      "0x55d398326f99059ff775485246999027b3197955",
    ],
    to: "0x150bb5813a13c872aa82dcf0c41b1f04c0d3d1d7",
    deadline: 999n,
  }).length,
  228,
);
eq("decodeUint on empty result is zero", decodeUint("0x"), 0n);
eq("decodeUint on null is zero", decodeUint(null), 0n);
eq("decodeUint parses a hex word", decodeUint("0x1f"), 31n);

const word = (n: bigint) => n.toString(16).padStart(64, "0");
const amountsHex = `0x${word(32n)}${word(2n)}${word(123n)}${word(456n)}`;
eq(
  "decodeUintArray reads a uint256[] return value",
  decodeUintArray(amountsHex).map(String).join(","),
  "123,456",
);

// ---- withdrawal split (commission) ----------------------------------------
eq("5% of 10 -> fee 0.5", splitWithdrawal("10", 18, 500).fee, `0.5${"0".repeat(17)}`);
eq("5% of 10 -> net 9.5", splitWithdrawal("10", 18, 500).net, `9.5${"0".repeat(17)}`);
eq("5% of 1 -> fee 0.05", splitWithdrawal("1", 18, 500).fee, `0.05${"0".repeat(16)}`);
eq("5% of 1 -> net 0.95", splitWithdrawal("1", 18, 500).net, `0.95${"0".repeat(16)}`);
eq(
  "0% commission passes the whole amount through",
  splitWithdrawal("10", 18, 0).net,
  `1${"0".repeat(1)}.${"0".repeat(18)}`,
);
eq("gross is unchanged", splitWithdrawal("10", 18, 500).gross, `10.${D18}`);

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
