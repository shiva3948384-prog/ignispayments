// Checkout helpers: wallet payment URIs + explorer links (offline).
//
//   npx tsx scripts/checkout-test.ts   (or: npm run checkout-test)

import { findCurrency } from "../src/lib/currencies";
import { paymentUri, paymentUriSupportsAmount, toBaseUnits } from "../src/lib/payment-uri";
import { addressUrlPrefix, txUrl, txUrlPrefix } from "../src/lib/explorer";
import {
  isCheckDue,
  LIVE_CHECK_INTERVAL_MS,
  MANUAL_CHECK_INTERVAL_MS,
} from "../src/lib/watcher/check";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(label: string, got: unknown, want: unknown): void {
  check(label, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

const cur = (id: string) => {
  const c = findCurrency(id);
  if (!c) throw new Error(`test setup: unknown currency ${id}`);
  return c;
};

// ---- toBaseUnits -----------------------------------------------------------
eq("base units: 1 ETH", toBaseUnits("1", 18), "1000000000000000000");
eq("base units: 0.5 ETH", toBaseUnits("0.5", 18), "500000000000000000");
eq("base units: 0", toBaseUnits("0", 8), "0");
eq("base units: 1.23456789 (8dp)", toBaseUnits("1.23456789", 8), "123456789");
eq("base units: 1 satoshi", toBaseUnits("0.00000001", 8), "1");
eq("base units: 12.5 USDT (6dp)", toBaseUnits("12.5", 6), "12500000");
eq("base units: 10 (6dp)", toBaseUnits("10", 6), "10000000");
eq("base units: garbage -> 0", toBaseUnits("abc", 18), "0");

// ---- payment URIs ----------------------------------------------------------
eq("uri: BTC BIP21", paymentUri(cur("BTC"), "bc1qxyz", "0.5"), "bitcoin:bc1qxyz?amount=0.5");
eq(
  "uri: BCH strips + re-adds prefix",
  paymentUri(cur("BCH"), "bitcoincash:qxyz", "1.5"),
  "bitcoincash:qxyz?amount=1.5",
);
eq("uri: BCH bare address", paymentUri(cur("BCH"), "qxyz", "1.5"), "bitcoincash:qxyz?amount=1.5");
eq("uri: LTC", paymentUri(cur("LTC"), "ltc1abc", "2"), "litecoin:ltc1abc?amount=2");
eq("uri: DOGE", paymentUri(cur("DOGE"), "Daddr", "100"), "dogecoin:Daddr?amount=100");
eq(
  "uri: ETH native EIP-681",
  paymentUri(cur("ETH"), "0xTo", "1"),
  "ethereum:0xTo@1?value=1000000000000000000",
);
eq(
  "uri: USDT.ERC20 EIP-681 token transfer",
  paymentUri(cur("USDT.ERC20"), "0xTo", "10"),
  "ethereum:0xdAC17F958D2ee523a2206206994597C13D831ec7@1/transfer?address=0xTo&uint256=10000000",
);
eq("uri: TRX native", paymentUri(cur("TRX"), "Taddr", "10"), "tron:Taddr?amount=10000000");
eq("uri: TRC20 token -> address only", paymentUri(cur("USDT.TRC20"), "Taddr", "10"), "tron:Taddr");
eq("uri: SOL native", paymentUri(cur("SOL"), "SOLaddr", "1.5"), "solana:SOLaddr?amount=1.5");
eq(
  "uri: USDC.SOL includes spl-token",
  paymentUri(cur("USDC.SOL"), "SOLaddr", "0.1"),
  "solana:SOLaddr?amount=0.1&spl-token=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
);
eq(
  "uri: TON transfer",
  paymentUri(cur("TON"), "UQaddr", "5"),
  "ton://transfer/UQaddr?amount=5000000000",
);
eq("uri: unknown currency -> bare address", paymentUri(undefined, "0xabc", "1"), "0xabc");

// ---- which coins get an amount-bearing QR by default -----------------------
// Native-coin amount URIs are widely read; token-transfer URIs are not (Binance
// would surface the contract), so those default to the bare address.
eq("qr: BTC amount supported", paymentUriSupportsAmount(cur("BTC")), true);
eq("qr: BCH amount supported", paymentUriSupportsAmount(cur("BCH")), true);
eq("qr: LTC amount supported", paymentUriSupportsAmount(cur("LTC")), true);
eq("qr: DOGE amount supported", paymentUriSupportsAmount(cur("DOGE")), true);
eq("qr: SOL amount supported", paymentUriSupportsAmount(cur("SOL")), true);
eq("qr: TON amount supported", paymentUriSupportsAmount(cur("TON")), true);
eq("qr: ETH native amount supported", paymentUriSupportsAmount(cur("ETH")), true);
eq("qr: BNB native amount supported", paymentUriSupportsAmount(cur("BNB")), true);
eq("qr: TRX native amount supported", paymentUriSupportsAmount(cur("TRX")), true);
eq("qr: USDT.BEP20 token -> address first", paymentUriSupportsAmount(cur("USDT.BEP20")), false);
eq("qr: USDT.ERC20 token -> address first", paymentUriSupportsAmount(cur("USDT.ERC20")), false);
eq("qr: USDC.ERC20 token -> address first", paymentUriSupportsAmount(cur("USDC.ERC20")), false);
eq("qr: USDC.SOL spl-token amount supported (Solana Pay)", paymentUriSupportsAmount(cur("USDC.SOL")), true);
eq("qr: USDT.TRC20 token -> address first", paymentUriSupportsAmount(cur("USDT.TRC20")), false);
eq("qr: unknown -> not supported", paymentUriSupportsAmount(undefined), false);

// ---- explorer links --------------------------------------------------------
eq("explorer: BTC tx prefix", txUrlPrefix(cur("BTC")), "https://mempool.space/tx/");
eq("explorer: BCH tx prefix", txUrlPrefix(cur("BCH")), "https://blockchair.com/bitcoin-cash/transaction/");
eq("explorer: LTC tx prefix", txUrlPrefix(cur("LTC")), "https://litecoinspace.org/tx/");
eq("explorer: DOGE tx prefix", txUrlPrefix(cur("DOGE")), "https://dogechain.info/tx/");
eq("explorer: ETH tx prefix", txUrlPrefix(cur("ETH")), "https://etherscan.io/tx/");
eq("explorer: BEP20 tx prefix", txUrlPrefix(cur("USDT.BEP20")), "https://bscscan.com/tx/");
eq("explorer: POLYGON tx prefix", txUrlPrefix(cur("POL")), "https://polygonscan.com/tx/");
eq("explorer: AVAXC tx prefix", txUrlPrefix(cur("AVAX")), "https://snowtrace.io/tx/");
eq("explorer: TRON tx prefix", txUrlPrefix(cur("TRX")), "https://tronscan.org/#/transaction/");
eq("explorer: SOL tx prefix", txUrlPrefix(cur("SOL")), "https://solscan.io/tx/");
eq("explorer: TON tx prefix", txUrlPrefix(cur("TON")), "https://tonviewer.com/transaction/");
eq("explorer: SOL address uses /account/", addressUrlPrefix(cur("SOL")), "https://solscan.io/account/");
eq("explorer: TON address is root", addressUrlPrefix(cur("TON")), "https://tonviewer.com/");
eq("explorer: txUrl joins + encodes", txUrl(cur("TON"), "abc/d=="), "https://tonviewer.com/transaction/abc%2Fd%3D%3D");

// ---- isCheckDue: poll throttle vs. the buyer's "check now" -----------------
// The status feed polls every 3 s; a forced check (the checkout button) may
// jump that throttle down to a 1 s floor, but terminal payments are never
// re-scanned no matter what.
const T = 1_000_000;
/** Minimal Payment stub — `isCheckDue` only reads status + lastCheckedAt. */
const due = (status: string, last: number | null, now = T, force = false) =>
  isCheckDue(
    {
      status,
      lastCheckedAt: last == null ? null : new Date(last),
    } as never,
    now,
    force,
  );

eq("checkDue: poll throttle window", LIVE_CHECK_INTERVAL_MS, 3000);
eq("checkDue: manual floor window", MANUAL_CHECK_INTERVAL_MS, 1000);
check("checkDue: never checked -> due", due("waiting", null) === true);
check("checkDue: waiting, polled 1s ago -> throttled", due("waiting", T - 1000) === false);
check("checkDue: waiting, polled 3.5s ago -> due", due("waiting", T - 3500) === true);
check("checkDue: manual 1s ago -> due (jumps throttle)", due("waiting", T - 1000, T, true) === true);
check("checkDue: manual 0.5s ago -> 1s floor blocks", due("waiting", T - 500, T, true) === false);
check("checkDue: confirming manual -> due", due("confirming", T - 1500, T, true) === true);
check("checkDue: finished is never scanned", due("finished", null) === false);
check("checkDue: finished manual -> still not scanned", due("finished", T - 9000, T, true) === false);
check("checkDue: expired is never scanned", due("expired", null, T, true) === false);

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
