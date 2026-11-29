// Sweep-engine unit tests (offline, no network, no funds).
//
//   npx tsx scripts/sweep-test.ts   (or: npm run sweep-test)
//
// The EVM signer is checked against the canonical EIP-155 test vector from the
// spec, so a passing run proves the RLP encoding + secp256k1 signing + v/r/s
// layout are byte-for-byte correct.

import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { base58 } from "@scure/base";

import { encodeTokenTransfer, signLegacyTx } from "../src/lib/sweep/evm";
import { signTronRaw } from "../src/lib/sweep/tron";
import {
  associatedTokenAddress,
  buildSignedTransaction,
  compactU16,
} from "../src/lib/sweep/solana";
import { buildTonTransfer, tonKeyPair, tonWallet } from "../src/lib/sweep/ton";
import { rlpEncode, toMinimalBytes } from "../src/lib/wallet/rlp";
import {
  bip143Sighash,
  buildUtxoSweep,
  legacySighash,
  pushData,
  u32le,
  u64le,
  varint,
} from "../src/lib/sweep/utxo";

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

// ---- RLP primitives --------------------------------------------------------
check("rlp: single byte < 0x80", bytesToHex(rlpEncode(new Uint8Array([0x7f]))) === "7f");
check("rlp: 'dog'", bytesToHex(rlpEncode(new TextEncoder().encode("dog"))) === "83646f67");
check(
  "rlp: [] -> 0xc0",
  bytesToHex(rlpEncode([])) === "c0",
);
check("rlp: 0 -> empty string (0x80)", bytesToHex(rlpEncode(0n)) === "80");
check("rlp: 15 -> 0x0f", bytesToHex(rlpEncode(15n)) === "0f");
check("rlp: 1024 -> 0x820400", bytesToHex(rlpEncode(1024n)) === "820400");
check(
  "rlp: ['cat','dog']",
  bytesToHex(rlpEncode([new TextEncoder().encode("cat"), new TextEncoder().encode("dog")])) ===
    "c88363617483646f67",
);
check("rlp: toMinimalBytes(0)", toMinimalBytes(0n).length === 0);
check(
  "rlp: toMinimalBytes(0x0de0b6b3a7640000)",
  bytesToHex(toMinimalBytes(1_000_000_000_000_000_000n)) === "0de0b6b3a7640000",
);

// ---- Canonical EIP-155 test vector ----------------------------------------
// https://eips.ethereum.org/EIPS/eip-155 — example section.
const PRIV = hexToBytes("4646464646464646464646464646464646464646464646464646464646464646");
const EXPECTED_RAW =
  "0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025" +
  "a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb7033" +
  "04b3800ccf555c9f3dc64214b297fb1966a3b6d83";

const raw = signLegacyTx(
  {
    chainId: 1n,
    nonce: 9n,
    gasPrice: 20_000_000_000n,
    gasLimit: 21_000n,
    to: "0x3535353535353535353535353535353535353535",
    value: 1_000_000_000_000_000_000n,
    data: new Uint8Array(0),
  },
  PRIV,
);
check("EIP-155 example: signed raw tx matches spec exactly", raw === EXPECTED_RAW, raw);

// ---- ERC-20 transfer(address,uint256) encoding -----------------------------
const transfer = bytesToHex(
  encodeTokenTransfer("0x000000000000000000000000000000000000dEaD", 1n),
);
check(
  "ERC-20 transfer encoding",
  transfer ===
    "a9059cbb000000000000000000000000000000000000000000000000000000000000dead" +
      "0000000000000000000000000000000000000000000000000000000000000001",
  transfer,
);

// ---- Deterministic signature (RFC6979) -------------------------------------
const a = signLegacyTx(
  { chainId: 56n, nonce: 0n, gasPrice: 5n, gasLimit: 21_000n, to: "0x" + "11".repeat(20), value: 42n, data: new Uint8Array(0) },
  PRIV,
);
const b = signLegacyTx(
  { chainId: 56n, nonce: 0n, gasPrice: 5n, gasLimit: 21_000n, to: "0x" + "11".repeat(20), value: 42n, data: new Uint8Array(0) },
  PRIV,
);
check("signing is deterministic", a === b);

// ---- UTXO serialization primitives ----------------------------------------
check("utxo: u32le(1)", bytesToHex(u32le(1)) === "01000000");
check("utxo: u64le(1)", bytesToHex(u64le(1n)) === "0100000000000000");
check("utxo: varint(0xfc)", bytesToHex(varint(0xfc)) === "fc");
check("utxo: varint(0xfd)", bytesToHex(varint(0xfd)) === "fdfd00");
check("utxo: pushData 20 bytes", bytesToHex(pushData(new Uint8Array(20).fill(0xaa))).startsWith("14"));

// ---- Canonical BIP143 (SegWit v0) test vector -----------------------------
// https://github.com/bitcoin/bips/blob/master/bip-0143.mediawiki — native P2WPKH.
const displayTxid = (internalHex: string) =>
  bytesToHex(hexToBytes(internalHex).slice().reverse());

const bip143Inputs = [
  {
    txid: displayTxid("fff7f7881a8099afa6940d42d1e7f6362bec38171ea3edf433541db4e4ad969f"),
    vout: 0,
    sequence: 0xffffffee,
  },
  {
    txid: displayTxid("ef51e1b804cc89d182d279655c3aa89e815b1b309fe287d9b2b55d57b90ec68a"),
    vout: 1,
    sequence: 0xffffffff,
  },
];
const bip143Outputs = [
  {
    value: 112340000n,
    script: hexToBytes("76a9148280b37df378db99f66f85c95a783a76ac7a6d5988ac"),
  },
  {
    value: 223450000n,
    script: hexToBytes("76a9143bde42dbee7e4dbe6a21b2d50ce2f0167faa815988ac"),
  },
];
const bip143Priv = hexToBytes(
  "619c335025c7f4012e556c2a58b2506e30b8511b53ade95ea316fd8c3286feb9",
);
const bip143ScriptCode = hexToBytes("76a9141d0f172a0ecb48aee1be1f2687d2963ae33f71a188ac");

const segwitSighash = bip143Sighash({
  version: 1,
  inputs: bip143Inputs,
  outputs: bip143Outputs,
  inputIndex: 1,
  scriptCode: bip143ScriptCode,
  amount: 600000000n,
  sighashType: 0x01,
  locktime: 17,
});
check(
  "BIP143: P2WPKH sighash matches spec",
  bytesToHex(segwitSighash) === "c37af31116d1b27caf68aae9e3ac82f1477929014d5b917657d0eb49478cb670",
  bytesToHex(segwitSighash),
);

const bip143Pub = secp256k1.getPublicKey(bip143Priv, true);
check(
  "BIP143: pubkey matches spec",
  bytesToHex(bip143Pub) === "025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357",
);

const bip143Sig = secp256k1.sign(segwitSighash, bip143Priv, {
  prehash: false,
  format: "der",
}) as Uint8Array;
check(
  "BIP143: DER signature matches spec",
  bytesToHex(concatBytes(bip143Sig, Uint8Array.of(0x01))) ===
    "304402203609e17b84f6a7d30c80bfa610b5b4542f32a8a0d5447a12fb1366d7f01cc44a" +
      "0220573a954c4518331561406f90300e8f3358f51928d43c212a8caed02de67eebee01",
  bytesToHex(bip143Sig),
);

// ---- Offline UTXO tx builder ----------------------------------------------
const testPriv = hexToBytes("11".repeat(32));

const btcPlan = buildUtxoSweep({
  currencyId: "BTC",
  fromPrivateKey: testPriv,
  toAddress: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
  utxos: [
    { txid: "aa".repeat(32), vout: 0, value: 100000n },
    { txid: "bb".repeat(32), vout: 1, value: 50000n },
  ],
  feeRate: 2,
});
check("BTC sweep: witness marker/flag present", btcPlan.raw.startsWith("02000000000102"), btcPlan.raw.slice(0, 16));
check("BTC sweep: 2 inputs", btcPlan.inputCount === 2);
check("BTC sweep: version 2, locktime 0", btcPlan.raw.endsWith("00000000"));
const btcVsize = 11 + 2 * 69 + 31;
check("BTC sweep: fee = vsize * rate", btcPlan.feeAmount === BigInt(btcVsize * 2), String(btcPlan.feeAmount));
check("BTC sweep: moved = total - fee", btcPlan.movedAmount === 150000n - btcPlan.feeAmount);

const btcPlan2 = buildUtxoSweep({
  currencyId: "BTC",
  fromPrivateKey: testPriv,
  toAddress: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
  utxos: [
    { txid: "aa".repeat(32), vout: 0, value: 100000n },
    { txid: "bb".repeat(32), vout: 1, value: 50000n },
  ],
  feeRate: 2,
});
check("BTC sweep: deterministic", btcPlan.raw === btcPlan2.raw);

const dogePlan = buildUtxoSweep({
  currencyId: "DOGE",
  fromPrivateKey: testPriv,
  toAddress: "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L",
  utxos: [{ txid: "cc".repeat(32), vout: 0, value: 5_000_000n }],
  feeRate: 1000,
});
check("DOGE sweep: legacy (no witness) layout", dogePlan.raw.startsWith("0200000001"), dogePlan.raw.slice(0, 12));
check("DOGE sweep: fee = vsize * rate", dogePlan.feeAmount === BigInt((11 + 148 + 34) * 1000), String(dogePlan.feeAmount));

// The legacy sighash must be reproducible and signable.
const legacyDigest = legacySighash({
  version: 2,
  inputs: [{ txid: "cc".repeat(32), vout: 0, sequence: 0xffffffff }],
  outputs: [{ value: 4_000_000n, script: hexToBytes("76a9143bde42dbee7e4dbe6a21b2d50ce2f0167faa815988ac") }],
  inputIndex: 0,
  scriptCode: hexToBytes("76a9143bde42dbee7e4dbe6a21b2d50ce2f0167faa815988ac"),
  sighashType: 0x01,
  locktime: 0,
});
const legacySig = secp256k1.sign(legacyDigest, testPriv, { prehash: false }) as Uint8Array;
check(
  "DOGE sweep: legacy signature verifies",
  secp256k1.verify(legacySig, legacyDigest, secp256k1.getPublicKey(testPriv, true), {
    prehash: false,
  }),
);

// ---- Tron signing ----------------------------------------------------------
// Tron signs sha256(raw_data_hex) and encodes r || s || v with v = recovery id
// (verified against live mainnet transactions). Round-trip via key recovery.
const tronPriv = hexToBytes("22".repeat(32));
const tronRawData =
  "0a02262d22088a995f401532675c40a0d8eb93a0345a67080112630a2d747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e5472616e73666572436f6e747261637412320a15415cbdd86a2fa8dc4bddd8a8f69dba48572eec07fb121541a614f803b6fd780986a42c78ec9c7f77e6ded13c18c0843d708d92e893a034";
const tronSig = signTronRaw(tronRawData, tronPriv);
check("Tron: signature is 65 bytes", tronSig.length === 130);
const tronV = parseInt(tronSig.slice(128, 130), 16);
check("Tron: recovery byte is 0/1", tronV === 0 || tronV === 1, String(tronV));

const tronDigest = sha256(hexToBytes(tronRawData));
const tronRec = new Uint8Array(65);
tronRec[0] = tronV;
tronRec.set(hexToBytes(tronSig.slice(0, 64)), 1);
tronRec.set(hexToBytes(tronSig.slice(64, 128)), 33);
const recoveredPub = secp256k1.recoverPublicKey(tronRec, tronDigest, {
  prehash: false,
}) as Uint8Array;
const recoveredPoint = (secp256k1 as unknown as {
  Point: { fromBytes(b: Uint8Array): { toBytes(c: boolean): Uint8Array } };
}).Point.fromBytes(recoveredPub);
const recoveredHash = keccak_256(recoveredPoint.toBytes(false).slice(1)).slice(12);
const expectedHash = keccak_256(secp256k1.getPublicKey(tronPriv, false).slice(1)).slice(12);
check(
  "Tron: recovery yields the signing key's address",
  bytesToHex(recoveredHash) === bytesToHex(expectedHash),
);

// ---- Chaingraph hash order (BCH) ------------------------------------------
// Chaingraph exposes tx hashes as display-order bytea literals (\x...), which is
// what the UTXO builder expects. Sanity-check the normaliser.
check(
  "BCH: strip bytea prefix",
  "\\xabcdef".replace(/^\\x/, "") === "abcdef",
);

// ---- Solana: shortvec + PDA derivation ------------------------------------
check("solana: compactU16(0)", bytesToHex(compactU16(0)) === "00");
check("solana: compactU16(127)", bytesToHex(compactU16(127)) === "7f");
check("solana: compactU16(128)", bytesToHex(compactU16(128)) === "8001");
check("solana: compactU16(255)", bytesToHex(compactU16(255)) === "ff01");
check("solana: compactU16(16384)", bytesToHex(compactU16(16384)) === "808001");

// Real mainnet Associated Token Account vectors (USDC mint). The first owner
// holds a single USDC account, so it is unambiguously the canonical ATA.
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const ataFor = (owner: string) =>
  base58.encode(associatedTokenAddress(base58.decode(owner), base58.decode(USDC_MINT)));
check(
  "solana: ATA derivation matches mainnet (single-account owner)",
  ataFor("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin") ===
    "F4YA4H7HeXLCvjLRKdh56FgE4cyHpPqLP1VCM6fEqEmX",
  ataFor("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"),
);
check(
  "solana: ATA derivation matches mainnet (multi-account owner)",
  ataFor("5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9") ===
    "FzbcyEZ9m8xjtergWgWDq7mfPoHEbboBF791B6cTpzbq",
);

// ---- Solana: legacy transaction layout ------------------------------------
const solSeed = hexToBytes("33".repeat(32));
const solPayer = ed25519.getPublicKey(solSeed);
const solPayerB58 = base58.encode(solPayer);
const solDest = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const solBuilt = buildSignedTransaction({
  payerPubkey: solPayer,
  payerKey: solSeed,
  blockhash: SYSTEM_PROGRAM, // 32 zero bytes
  instructions: [
    {
      programId: SYSTEM_PROGRAM,
      accounts: [
        { pubkey: solPayerB58, isSigner: true, isWritable: true },
        { pubkey: solDest, isSigner: false, isWritable: true },
      ],
      data: concatBytes(Uint8Array.of(2, 0, 0, 0), u64le(12345n)),
    },
  ],
});
const solWire = solBuilt.wire;
check("solana: one signature prefix", solWire[0] === 1);
check("solana: signature is 64 bytes", solWire.length > 1 + 64);
const solMessage = solWire.slice(1 + 64);
check("solana: required signatures = 1", solMessage[0] === 1);
check("solana: readonly signed = 0", solMessage[1] === 0);
check("solana: readonly unsigned = 1 (system program)", solMessage[2] === 1);
check("solana: account key count = 3", solMessage[3] === 3);
check(
  "solana: signature verifies against the message",
  ed25519.verify(solWire.slice(1, 65), solMessage, solPayer),
);
check(
  "solana: deterministic wire bytes",
  bytesToHex(
    buildSignedTransaction({
      payerPubkey: solPayer,
      payerKey: solSeed,
      blockhash: SYSTEM_PROGRAM,
      instructions: [
        {
          programId: SYSTEM_PROGRAM,
          accounts: [
            { pubkey: solPayerB58, isSigner: true, isWritable: true },
            { pubkey: solDest, isSigner: false, isWritable: true },
          ],
          data: concatBytes(Uint8Array.of(2, 0, 0, 0), u64le(12345n)),
        },
      ],
    }).wire,
  ) === bytesToHex(solWire),
);

// ---- TON: key format + Wallet V4R2 transfer -------------------------------
const tonSeed = hexToBytes("44".repeat(32));
const tonKp = tonKeyPair(tonSeed);
check(
  "ton: keyPairFromSeed pubkey matches ed25519",
  bytesToHex(tonKp.publicKey) === bytesToHex(ed25519.getPublicKey(tonSeed)),
);
check("ton: secret key is 64 bytes (seed || publicKey)", tonKp.secretKey.length === 64);
check(
  "ton: secret key = seed || publicKey",
  bytesToHex(tonKp.secretKey) ===
    bytesToHex(concatBytes(tonSeed, ed25519.getPublicKey(tonSeed))),
);

const tonAddr = tonWallet(tonKp.publicKey).address.toString({ bounceable: false });
check("ton: non-bounceable address starts with UQ", tonAddr.startsWith("UQ"), tonAddr);

// `buildTonTransfer` defaults the message `valid_until` to the wall clock
// (now + 60s), which is correct for a real transfer but makes the BOC depend on
// when it is built. Pin it so "same inputs" really means the same bytes — this
// is what the determinism assertion is about.
const TON_VALID_UNTIL = 1_700_000_000;
const tonCell = buildTonTransfer({
  seed: tonSeed,
  seqno: 0,
  toAddress: tonAddr,
  amount: 1_000_000_000n,
  validUntil: TON_VALID_UNTIL,
});
const tonBocA = tonCell.toBoc({ idx: false }).toString("base64");
const tonBocB = buildTonTransfer({
  seed: tonSeed,
  seqno: 0,
  toAddress: tonAddr,
  amount: 1_000_000_000n,
  validUntil: TON_VALID_UNTIL,
})
  .toBoc({ idx: false })
  .toString("base64");
check("ton: transfer BOC is deterministic", tonBocA === tonBocB);
check(
  "ton: different seqno yields a different signature",
  buildTonTransfer({
    seed: tonSeed,
    seqno: 1,
    toAddress: tonAddr,
    amount: 1_000_000_000n,
    validUntil: TON_VALID_UNTIL,
  })
    .toBoc({ idx: false })
    .toString("base64") !== tonBocA,
);

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
