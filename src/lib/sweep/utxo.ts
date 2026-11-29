// UTXO fund sweeping for Bitcoin, Litecoin, Bitcoin Cash and Dogecoin.
//
// All four are UTXO chains but differ in how (and whether) signatures commit to
// the input amounts:
//   * BTC / LTC use native SegWit P2WPKH deposit addresses  -> BIP143 sighash
//   * BCH uses legacy P2PKH addresses but the post-fork BIP143 digest with the
//     SIGHASH_FORKID bit (0x41)
//   * DOGE uses legacy P2PKH with the classic pre-SegWit sighash (0x01)
//
// Because every input belongs to the SAME deposit address we already know the
// scriptPubKey (and, for BIP143, the amounts), so we never need to fetch the
// previous transactions — only the list of unspent outputs.
//
// Data sources (all keyless, override via env):
//   * BTC  Esplora  (mempool.space)                     BTC_API_URL
//   * LTC  Esplora  (litecoinspace.org)                 LTC_API_URL
//   * BCH  Chaingraph GraphQL                           BCH_CHAINGRAPH_URL
//   * DOGE BlockCypher                                  DOGE_API_URL

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { base58, bech32, bech32m } from "@scure/base";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

import type { Currency } from "@/lib/currencies";
import { sha256d } from "@/lib/wallet/common";
import { getJson, httpFetch, postJson } from "@/lib/watcher/http";

// --- serialization primitives ----------------------------------------------

export function u32le(n: number): Uint8Array {
  const out = new Uint8Array(4);
  out[0] = n & 0xff;
  out[1] = (n >>> 8) & 0xff;
  out[2] = (n >>> 16) & 0xff;
  out[3] = (n >>> 24) & 0xff;
  return out;
}

export function u64le(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let n = value;
  for (let i = 0; i < 8; i++) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

export function varint(n: number): Uint8Array {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, (n >>> 8) & 0xff);
  if (n <= 0xffffffff) {
    return Uint8Array.of(0xfe, n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
  }
  throw new Error("varint too large");
}

/** Minimal push of a byte string in a scriptSig. */
export function pushData(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 0x4c) return concatBytes(Uint8Array.of(bytes.length), bytes);
  if (bytes.length <= 0xff) return concatBytes(Uint8Array.of(0x4c, bytes.length), bytes);
  return concatBytes(Uint8Array.of(0x4d, bytes.length & 0xff, (bytes.length >>> 8) & 0xff), bytes);
}

function reverse(bytes: Uint8Array): Uint8Array {
  return bytes.slice().reverse();
}

function h160(input: Uint8Array): Uint8Array {
  return ripemd160(sha256(input));
}

const P2PKH_PREFIX = Uint8Array.of(0x76, 0xa9, 0x14);
const P2PKH_SUFFIX = Uint8Array.of(0x88, 0xac);

export function p2pkhScript(hash160: Uint8Array): Uint8Array {
  return concatBytes(P2PKH_PREFIX, hash160, P2PKH_SUFFIX);
}

/** scriptCode used by BIP143 for a P2WPKH spend (the P2PKH script of the key). */
export function p2wpkhScriptCode(hash160: Uint8Array): Uint8Array {
  return p2pkhScript(hash160);
}

// --- sighash ---------------------------------------------------------------

export type TxInput = { txid: string; vout: number; sequence: number };
export type TxOutput = { value: bigint; script: Uint8Array };

function outpointBytes(input: TxInput): Uint8Array {
  return concatBytes(reverse(hexToBytes(input.txid)), u32le(input.vout));
}

function serializeOutputs(outputs: TxOutput[]): Uint8Array {
  return concatBytes(
    ...outputs.map((o) => concatBytes(u64le(o.value), varint(o.script.length), o.script)),
  );
}

/**
 * BIP143 (SegWit v0) signature hash. Also used by Bitcoin Cash for its
 * post-fork P2PKH spends (with sighashType 0x41).
 */
export function bip143Sighash(params: {
  version: number;
  inputs: TxInput[];
  outputs: TxOutput[];
  inputIndex: number;
  scriptCode: Uint8Array;
  amount: bigint;
  sighashType: number;
  locktime: number;
}): Uint8Array {
  const { version, inputs, outputs, inputIndex, scriptCode, amount, sighashType, locktime } =
    params;

  const hashPrevouts = sha256d(concatBytes(...inputs.map(outpointBytes)));
  const hashSequence = sha256d(concatBytes(...inputs.map((i) => u32le(i.sequence))));
  const hashOutputs = sha256d(serializeOutputs(outputs));

  const preimage = concatBytes(
    u32le(version),
    hashPrevouts,
    hashSequence,
    outpointBytes(inputs[inputIndex]),
    varint(scriptCode.length),
    scriptCode,
    u64le(amount),
    u32le(inputs[inputIndex].sequence),
    hashOutputs,
    u32le(locktime),
    u32le(sighashType),
  );

  return sha256d(preimage);
}

/** Classic pre-SegWit signature hash (SIGHASH_ALL only). */
export function legacySighash(params: {
  version: number;
  inputs: TxInput[];
  outputs: TxOutput[];
  inputIndex: number;
  scriptCode: Uint8Array;
  sighashType: number;
  locktime: number;
}): Uint8Array {
  const { version, inputs, outputs, inputIndex, scriptCode, sighashType, locktime } = params;

  const serializedInputs = concatBytes(
    ...inputs.map((input, i) => {
      const script = i === inputIndex ? scriptCode : new Uint8Array(0);
      return concatBytes(
        outpointBytes(input),
        varint(script.length),
        script,
        u32le(input.sequence),
      );
    }),
  );

  const preimage = concatBytes(
    u32le(version),
    varint(inputs.length),
    serializedInputs,
    varint(outputs.length),
    serializeOutputs(outputs),
    u32le(locktime),
    u32le(sighashType),
  );

  return sha256d(preimage);
}

// --- per-coin configuration ------------------------------------------------

export type CoinCfg = {
  api: "esplora" | "chaingraph" | "blockcypher";
  /** Address scheme of OUR deposit addresses. */
  script: "p2wpkh" | "p2pkh";
  /** BIP143 digest (segwit / BCH-forkid) vs classic legacy digest. */
  bip143: boolean;
  sighash: number;
  p2pkhVersion: number;
  p2shVersion: number;
  hrp?: string;
  feeEnv: string;
  /** Fallback sat/byte when the source has no fee endpoint. */
  feeDefault: number;
  apiEnv: string;
  apiDefault: string;
};

const COINS: Record<string, CoinCfg> = {
  BTC: {
    api: "esplora",
    script: "p2wpkh",
    bip143: true,
    sighash: 0x01,
    p2pkhVersion: 0x00,
    p2shVersion: 0x05,
    hrp: "bc",
    feeEnv: "BTC_FEE_SAT_PER_BYTE",
    feeDefault: 2,
    apiEnv: "BTC_API_URL",
    apiDefault: "https://mempool.space/api",
  },
  LTC: {
    api: "esplora",
    script: "p2wpkh",
    bip143: true,
    sighash: 0x01,
    p2pkhVersion: 0x30,
    p2shVersion: 0x32,
    hrp: "ltc",
    feeEnv: "LTC_FEE_SAT_PER_BYTE",
    feeDefault: 2,
    apiEnv: "LTC_API_URL",
    apiDefault: "https://litecoinspace.org/api",
  },
  BCH: {
    api: "chaingraph",
    script: "p2pkh",
    bip143: true, // BCH uses the BIP143 digest with SIGHASH_FORKID
    sighash: 0x41,
    p2pkhVersion: 0x00,
    p2shVersion: 0x05,
    feeEnv: "BCH_FEE_SAT_PER_BYTE",
    feeDefault: 1,
    apiEnv: "BCH_CHAINGRAPH_URL",
    apiDefault: "https://gql.chaingraph.pat.mn/v1/graphql",
  },
  DOGE: {
    api: "blockcypher",
    script: "p2pkh",
    bip143: false,
    sighash: 0x01,
    p2pkhVersion: 0x1e,
    p2shVersion: 0x16,
    feeEnv: "DOGE_FEE_SAT_PER_BYTE",
    feeDefault: 1000, // 1 DOGE / kB
    apiEnv: "DOGE_API_URL",
    apiDefault: "https://api.blockcypher.com/v1/doge/main",
  },
};

function cfgFor(currency: Currency): CoinCfg {
  const cfg = COINS[currency.id];
  if (!cfg) throw new Error(`No UTXO sweep configuration for ${currency.id}`);
  return cfg;
}

function apiBase(cfg: CoinCfg): string {
  return (process.env[cfg.apiEnv]?.trim() || cfg.apiDefault).replace(/\/$/, "");
}

// --- destination script ----------------------------------------------------

function base58checkDecode(address: string): Uint8Array {
  const full = base58.decode(address);
  if (full.length < 5) throw new Error(`Invalid base58 address: ${address}`);
  const payload = full.slice(0, -4);
  const checksum = full.slice(-4);
  const expect = sha256d(payload).slice(0, 4);
  let diff = 0;
  for (let i = 0; i < 4; i++) diff |= checksum[i] ^ expect[i];
  if (diff !== 0) throw new Error(`Bad base58 checksum: ${address}`);
  return payload;
}

/** Build the scriptPubKey that pays `address`, so we can send to any address type. */
export function destinationScript(address: string, cfg: CoinCfg): Uint8Array {
  const lower = address.toLowerCase();

  if (cfg.hrp && lower.startsWith(`${cfg.hrp}1`)) {
    let decoded: { prefix: string; words: number[] };
    try {
      decoded = bech32.decode(address as `${string}1${string}`);
    } catch {
      decoded = bech32m.decode(address as `${string}1${string}`);
    }
    const version = decoded.words[0];
    const program = Uint8Array.from(bech32.fromWords(decoded.words.slice(1)));
    const versionByte = version === 0 ? 0x00 : 0x50 + version;
    return concatBytes(Uint8Array.of(versionByte), pushData(program));
  }

  const payload = base58checkDecode(address);
  if (payload.length !== 21) throw new Error(`Unsupported address length: ${address}`);
  const version = payload[0];
  const hash = payload.slice(1);
  if (version === cfg.p2shVersion) {
    return concatBytes(Uint8Array.of(0xa9, 0x14), hash, Uint8Array.of(0x87)); // OP_HASH160 <20> OP_EQUAL
  }
  return p2pkhScript(hash);
}

// --- UTXO sources ----------------------------------------------------------

export type Utxo = { txid: string; vout: number; value: bigint };

async function listEsploraUtxos(base: string, address: string): Promise<Utxo[]> {
  const rows = await getJson<
    Array<{ txid: string; vout: number; value: number; status?: { confirmed?: boolean } }>
  >(`${base}/address/${address}/utxo`);
  return rows
    .filter((r) => r.status?.confirmed !== false)
    .map((r) => ({ txid: r.txid, vout: r.vout, value: BigInt(r.value) }));
}

type ChaingraphOutput = {
  transaction_hash: string;
  output_index: string;
  value_satoshis: string;
  spent_by: Array<{ outpoint_transaction_hash: string }>;
};

async function chaingraph<T>(query: string): Promise<T> {
  const res = await postJson<{ data?: T; errors?: Array<{ message?: string }> }>(
    apiBase(COINS.BCH),
    { query },
    { retries: 2 },
  );
  if (res.errors?.length) {
    throw new Error(`Chaingraph: ${res.errors[0].message ?? "query failed"}`);
  }
  return res.data as T;
}

async function listBchUtxos(hash160: Uint8Array): Promise<Utxo[]> {
  const locking = `{${bytesToHex(p2pkhScript(hash160))}}`;
  const data = await chaingraph<{ search_output: ChaingraphOutput[] }>(
    `{ search_output(
         args: { locking_bytecode_hex: "${locking}" },
         limit: 500,
         order_by: [ { transaction_hash: asc }, { output_index: asc } ]
       ) { transaction_hash output_index value_satoshis spent_by { outpoint_transaction_hash } } }`,
  );
  return (data.search_output ?? [])
    .filter((o) => !o.spent_by || o.spent_by.length === 0)
    .map((o) => ({
      // Chaingraph returns hashes as a Postgres bytea literal in display order.
      txid: o.transaction_hash.replace(/^\\x/, ""),
      vout: Number.parseInt(o.output_index, 10),
      value: BigInt(o.value_satoshis),
    }));
}

async function listDogeUtxos(address: string): Promise<Utxo[]> {
  const data = await getJson<{
    txrefs?: Array<{ tx_hash: string; tx_output_n: number; value: number; confirmations?: number }>;
  }>(`${apiBase(COINS.DOGE)}/addrs/${address}?unspentOnly=true`, { retries: 2 });
  return (data.txrefs ?? [])
    .filter((r) => (r.confirmations ?? 0) >= 1)
    .map((r) => ({ txid: r.tx_hash, vout: r.tx_output_n, value: BigInt(Math.trunc(r.value)) }));
}

// --- fees ------------------------------------------------------------------

async function esploraFee(base: string): Promise<number> {
  const fees = await getJson<{ halfHourFee?: number; fastestFee?: number }>(
    `${base}/v1/fees/recommended`,
  );
  const rate = Math.ceil(fees.halfHourFee || fees.fastestFee || 1);
  return Math.max(rate, 1);
}

async function feeRate(currency: Currency, cfg: CoinCfg): Promise<number> {
  const override = Number(process.env[cfg.feeEnv]);
  if (Number.isFinite(override) && override > 0) return Math.ceil(override);
  if (cfg.api === "esplora") {
    try {
      return await esploraFee(apiBase(cfg));
    } catch {
      return cfg.feeDefault;
    }
  }
  return cfg.feeDefault;
}

// --- size estimation -------------------------------------------------------

function inputVsize(cfg: CoinCfg): number {
  // Slightly conservative (worst-case DER signature) so we never underpay.
  return cfg.script === "p2wpkh" ? 69 : 148;
}

function outputVsize(script: Uint8Array): number {
  return 8 + varint(script.length).length + script.length;
}

// --- plan / build ----------------------------------------------------------

export type UtxoSweepPlan = {
  coinId: string;
  /** Raw signed transaction, hex, ready to broadcast. */
  raw: string;
  /** Amount moved (total in - fee) in base units. */
  movedAmount: bigint;
  /** Fee paid in base units. */
  feeAmount: bigint;
  inputCount: number;
  vsize: number;
};

function normalizeTxid(txid: string): string {
  return txid.replace(/^\\x/, "").replace(/^0x/, "").toLowerCase();
}

/**
 * Build and sign a sweep transaction from an explicit UTXO set and fee rate.
 * Pure / offline so it can be unit-tested (see scripts/sweep-test.ts).
 */
export function buildUtxoSweep(args: {
  currencyId: string;
  fromPrivateKey: Uint8Array;
  toAddress: string;
  utxos: Utxo[];
  feeRate: number;
}): UtxoSweepPlan {
  const { currencyId, fromPrivateKey, toAddress } = args;
  const cfg = COINS[currencyId];
  if (!cfg) throw new Error(`No UTXO sweep configuration for ${currencyId}`);

  const pub = secp256k1.getPublicKey(fromPrivateKey, true); // compressed
  const hash160 = h160(pub);

  const utxos = args.utxos.map((u) => ({ ...u, txid: normalizeTxid(u.txid) }));
  if (utxos.length === 0) throw new Error("No confirmed balance to sweep");

  const total = utxos.reduce((sum, u) => sum + u.value, 0n);

  const destScript = destinationScript(toAddress, cfg);
  const rate = Math.ceil(args.feeRate);

  const vsize = 11 + utxos.length * inputVsize(cfg) + outputVsize(destScript);
  const fee = BigInt(vsize * rate);
  if (total <= fee) {
    throw new Error("Balance too small to cover the sweep fee");
  }
  const movedAmount = total - fee;

  // Reject amounts that would be non-standard (dust) on the destination.
  const dust = destScript[0] === 0x00 ? 294n : 546n;
  if (movedAmount < dust) {
    throw new Error("Swept amount would be below the dust threshold");
  }

  const inputs: TxInput[] = utxos.map((u) => ({
    txid: u.txid,
    vout: u.vout,
    sequence: 0xffffffff,
  }));
  const outputs: TxOutput[] = [{ value: movedAmount, script: destScript }];

  const scriptCode = cfg.script === "p2wpkh" ? p2wpkhScriptCode(hash160) : p2pkhScript(hash160);

  const signatures = inputs.map((input, i) => {
    const sighash = cfg.bip143
      ? bip143Sighash({
          version: 2,
          inputs,
          outputs,
          inputIndex: i,
          scriptCode,
          amount: utxos[i].value,
          sighashType: cfg.sighash,
          locktime: 0,
        })
      : legacySighash({
          version: 2,
          inputs,
          outputs,
          inputIndex: i,
          scriptCode,
          sighashType: cfg.sighash,
          locktime: 0,
        });
    const der = secp256k1.sign(sighash, fromPrivateKey, {
      prehash: false,
      format: "der",
    }) as Uint8Array;
    return concatBytes(der, Uint8Array.of(cfg.sighash));
  });

  const hasWitness = cfg.script === "p2wpkh";
  const parts: Uint8Array[] = [u32le(2)];
  if (hasWitness) parts.push(Uint8Array.of(0x00, 0x01)); // marker + flag
  parts.push(varint(inputs.length));
  inputs.forEach((input, i) => {
    parts.push(reverse(hexToBytes(input.txid)), u32le(input.vout));
    const scriptSig = hasWitness
      ? new Uint8Array(0)
      : concatBytes(pushData(signatures[i]), pushData(pub));
    parts.push(varint(scriptSig.length), scriptSig, u32le(input.sequence));
  });
  parts.push(varint(outputs.length));
  for (const o of outputs) parts.push(u64le(o.value), varint(o.script.length), o.script);
  if (hasWitness) {
    for (const sig of signatures) {
      parts.push(varint(2), varint(sig.length), sig, varint(pub.length), pub);
    }
  }
  parts.push(u32le(0)); // locktime

  return {
    coinId: currencyId,
    raw: bytesToHex(concatBytes(...parts)),
    movedAmount,
    feeAmount: fee,
    inputCount: inputs.length,
    vsize,
  };
}

/** Fetch the deposit address's UTXOs and current fee rate, then build the sweep. */
export async function planUtxoSweep(args: {
  currency: Currency;
  fromPrivateKey: Uint8Array;
  fromAddress: string;
  toAddress: string;
}): Promise<UtxoSweepPlan> {
  const { currency, fromPrivateKey, fromAddress, toAddress } = args;
  const cfg = cfgFor(currency);
  const hash160 = h160(secp256k1.getPublicKey(fromPrivateKey, true));

  let utxos: Utxo[] = [];
  switch (cfg.api) {
    case "esplora":
      utxos = await listEsploraUtxos(apiBase(cfg), fromAddress);
      break;
    case "chaingraph":
      utxos = await listBchUtxos(hash160);
      break;
    case "blockcypher":
      utxos = await listDogeUtxos(fromAddress);
      break;
  }

  const rate = await feeRate(currency, cfg);
  return buildUtxoSweep({
    currencyId: currency.id,
    fromPrivateKey,
    toAddress,
    utxos,
    feeRate: rate,
  });
}

// --- broadcast -------------------------------------------------------------

export async function broadcastUtxo(currencyId: string, raw: string): Promise<string> {
  const cfg = COINS[currencyId];
  if (!cfg) throw new Error(`No UTXO sweep configuration for ${currencyId}`);

  if (cfg.api === "esplora") {
    const res = await httpFetch(`${apiBase(cfg)}/tx`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: raw,
      retries: 1,
    });
    const text = (await res.text()).trim();
    if (!res.ok) throw new Error(`Broadcast failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    return text.replace(/^"|"$/g, "");
  }

  if (cfg.api === "blockcypher") {
    const data = await postJson<{ tx?: { hash?: string } }>(`${apiBase(cfg)}/txs/push`, {
      tx: raw,
    });
    const hash = data.tx?.hash;
    if (!hash) throw new Error("BlockCypher did not return a tx hash");
    return hash;
  }

  // BCH via Chaingraph.
  const nodeId = await chaingraphNodeId();
  const data = await chaingraph<{
    send_transaction: {
      transaction_hash: string;
      transmission_success: boolean;
      validation_success: boolean;
      validation_error_message?: string | null;
      transmission_error_message?: string | null;
    };
  }>(
    `mutation { send_transaction(request: { encoded_hex: "${raw}", node_internal_id: ${nodeId} }) {
         transaction_hash transmission_success validation_success
         validation_error_message transmission_error_message } }`,
  );
  const result = data.send_transaction;
  if (!result.validation_success) {
    throw new Error(`Bitcoin Cash rejected the transaction: ${result.validation_error_message}`);
  }
  if (!result.transmission_success) {
    throw new Error(`Bitcoin Cash broadcast failed: ${result.transmission_error_message}`);
  }
  return result.transaction_hash.replace(/^\\x/, "");
}

/** Returns true if confirmed, false if failed, null while still pending. */
export async function utxoConfirmed(currencyId: string, txid: string): Promise<boolean | null> {
  const cfg = COINS[currencyId];
  if (!cfg) return null;
  const clean = txid.replace(/^\\x/, "").replace(/^0x/, "").toLowerCase();

  if (cfg.api === "esplora") {
    try {
      const res = await httpFetch(`${apiBase(cfg)}/tx/${clean}/status`);
      if (res.status === 404 || !res.ok) return null;
      const data = (await res.json()) as { confirmed?: boolean };
      return data.confirmed === true ? true : null;
    } catch {
      return null;
    }
  }

  if (cfg.api === "blockcypher") {
    try {
      const data = await getJson<{ confirmations?: number }>(`${apiBase(cfg)}/txs/${clean}`);
      return (data.confirmations ?? 0) >= 1 ? true : null;
    } catch {
      return null;
    }
  }

  // BCH: Confirmed once Chaingraph indexes a block inclusion for this tx.
  const lit = `\\\\x${clean}`;
  const data = await chaingraph<{
    transaction: Array<{ block_inclusions: unknown[] }>;
  }>(
    `{ transaction(where: { hash: { _eq: "${lit}" } }, limit: 1) {
         block_inclusions { block { height } } } }`,
  );
  const row = data.transaction?.[0];
  if (!row) return null;
  return row.block_inclusions.length > 0 ? true : null;
}

let cachedNodeId: number | null = null;
async function chaingraphNodeId(): Promise<number> {
  const envId = Number(process.env.BCH_CHAINGRAPH_NODE_ID);
  if (Number.isInteger(envId) && envId > 0) return envId;
  if (cachedNodeId != null) return cachedNodeId;
  const data = await chaingraph<{ node: Array<{ internal_id: number }> }>(
    `{ node(limit: 1) { internal_id } }`,
  );
  const id = data.node?.[0]?.internal_id;
  if (typeof id !== "number") throw new Error("Chaingraph: no BCH node available to broadcast");
  cachedNodeId = id;
  return id;
}
