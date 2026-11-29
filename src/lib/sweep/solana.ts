// Solana fund sweeping: native SOL and SPL tokens (e.g. USDC.SOL).
//
// We hand-build legacy transactions (no @solana/web3.js dependency) and sign
// them with the deposit address's ed25519 key. For SPL tokens we sweep the
// deposit address's token account into the merchant's associated token account
// (creating it idempotently first if it does not exist yet).
//
// RPC calls (public mainnet by default, override with SOLANA_RPC_URL):
//   getLatestBlockhash / getBalance / getTokenAccountsByOwner / getAccountInfo
//   sendTransaction / getSignatureStatuses

import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base58 } from "@scure/base";

import type { Currency } from "@/lib/currencies";
import { postJson } from "@/lib/watcher/http";

function rpcUrl(): string {
  return (process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com").trim();
}

type RpcResponse<T> = { result?: T; error?: { message?: string } };

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await postJson<RpcResponse<T>>(rpcUrl(), {
    jsonrpc: "2.0",
    id: 1,
    method,
    params,
  });
  if (res.error) throw new Error(`Solana RPC ${method} failed: ${res.error.message ?? "unknown"}`);
  return res.result as T;
}

const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const PDA_MARKER = utf8ToBytes("ProgramDerivedAddress");

// --- encoding helpers -------------------------------------------------------

/** Solana's shortvec (compact-u16) length encoding. */
export function compactU16(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  for (;;) {
    if (v < 0x80) {
      out.push(v);
      break;
    }
    out.push((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return Uint8Array.from(out);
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

function u32le(n: number): Uint8Array {
  return Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
}

export function isOnEd25519Curve(bytes: Uint8Array): boolean {
  try {
    (ed25519 as unknown as {
      Point: { fromBytes(b: Uint8Array): unknown };
    }).Point.fromBytes(bytes);
    return true;
  } catch {
    return false;
  }
}

/** findProgramAddress: lowest bump that yields an off-curve PDA. */
export function findProgramAddress(seeds: Uint8Array[], programId: Uint8Array): Uint8Array {
  for (let bump = 255; bump >= 0; bump--) {
    // sha256(seeds... || bump || programId || "ProgramDerivedAddress")
    const digest = sha256(
      concatBytes(...seeds, Uint8Array.of(bump), programId, PDA_MARKER),
    );
    if (!isOnEd25519Curve(digest)) return digest;
  }
  throw new Error("Unable to find a viable program address bump seed");
}

export function associatedTokenAddress(owner: Uint8Array, mint: Uint8Array): Uint8Array {
  return findProgramAddress(
    [owner, base58.decode(TOKEN_PROGRAM), mint],
    base58.decode(ATA_PROGRAM),
  );
}

// --- message building -------------------------------------------------------

export type AccountMeta = { pubkey: string; isSigner: boolean; isWritable: boolean };
export type Instruction = { programId: string; accounts: AccountMeta[]; data: Uint8Array };

function accountOrder(a: AccountMeta): number {
  if (a.isSigner) return a.isWritable ? 0 : 1;
  return a.isWritable ? 2 : 3;
}

export type BuiltTransaction = { wire: Uint8Array; signatureIndex: number };

/** Compile a legacy message + attach signatures, returning the wire bytes. */
export function buildSignedTransaction(args: {
  payerPubkey: Uint8Array;
  payerKey: Uint8Array;
  blockhash: string;
  instructions: Instruction[];
}): BuiltTransaction {
  const payer = base58.encode(args.payerPubkey);
  const metas = new Map<string, AccountMeta>();

  const addMeta = (m: AccountMeta) => {
    const existing = metas.get(m.pubkey);
    if (existing) {
      existing.isSigner ||= m.isSigner;
      existing.isWritable ||= m.isWritable;
    } else {
      metas.set(m.pubkey, { ...m });
    }
  };

  addMeta({ pubkey: payer, isSigner: true, isWritable: true });
  for (const ix of args.instructions) {
    addMeta({ pubkey: ix.programId, isSigner: false, isWritable: false });
    for (const m of ix.accounts) addMeta(m);
  }

  const ordered = [...metas.values()].sort((a, b) => accountOrder(a) - accountOrder(b));
  const indexOf = new Map<string, number>();
  ordered.forEach((m, i) => indexOf.set(m.pubkey, i));

  const signers = ordered.filter((m) => m.isSigner);
  const readonlySigners = signers.filter((m) => !m.isWritable).length;
  const readonlyUnsigned = ordered.filter((m) => !m.isSigner && !m.isWritable).length;
  const header = Uint8Array.of(signers.length, readonlySigners, readonlyUnsigned);

  const keys = concatBytes(...ordered.map((m) => base58.decode(m.pubkey)));
  const blockhashBytes = base58.decode(args.blockhash);

  const ixParts: Uint8Array[] = [compactU16(args.instructions.length)];
  for (const ix of args.instructions) {
    const programIndex = indexOf.get(ix.programId);
    const accountIndexes = ix.accounts.map((m) => {
      const idx = indexOf.get(m.pubkey);
      if (idx === undefined) throw new Error("Instruction account missing from message");
      return idx;
    });
    ixParts.push(
      Uint8Array.of(programIndex ?? 0),
      compactU16(accountIndexes.length),
      Uint8Array.from(accountIndexes),
      compactU16(ix.data.length),
      ix.data,
    );
  }

  const message = concatBytes(
    header,
    compactU16(ordered.length),
    keys,
    blockhashBytes,
    ...ixParts,
  );

  const signature = ed25519.sign(message, args.payerKey);
  const wire = concatBytes(compactU16(signers.length), signature, message);
  return { wire, signatureIndex: 0 };
}

// --- RPC sources ------------------------------------------------------------

async function latestBlockhash(): Promise<string> {
  const res = await rpc<{ value?: { blockhash?: string } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  const blockhash = res.value?.blockhash;
  if (!blockhash) throw new Error("Solana returned no recent blockhash");
  return blockhash;
}

async function nativeBalance(address: string): Promise<bigint> {
  const res = await rpc<{ value?: number }>("getBalance", [address]);
  return BigInt(res.value ?? 0);
}

type TokenAccounts = {
  value?: Array<{ pubkey?: string; account?: { data?: { parsed?: { info?: { tokenAmount?: { amount?: string } } } } } }>;
};

async function tokenAccounts(address: string, mint: string): Promise<TokenAccounts["value"]> {
  const res = await rpc<TokenAccounts>("getTokenAccountsByOwner", [
    address,
    { mint },
    { encoding: "jsonParsed" },
  ]);
  return res.value ?? [];
}

async function accountExists(address: string): Promise<boolean> {
  const res = await rpc<{ value?: unknown }>("getAccountInfo", [
    address,
    { encoding: "base64" },
  ]);
  return res.value != null;
}

// --- plan / build -----------------------------------------------------------

const BASE_FEE_LAMPORTS = 5_000n;
/** Rent-exempt minimum for a token account (165 bytes). */
const ATA_RENT_LAMPORTS = 2_039_280n;

export type SolanaSweepPlan = {
  wire: Uint8Array;
  /** Amount moved, in base units of the swept currency. */
  amount: bigint;
  feeLamports: bigint;
};

export async function planSolanaSweep(args: {
  currency: Currency;
  fromAddress: string;
  fromPrivateKey: Uint8Array;
  toAddress: string;
}): Promise<SolanaSweepPlan> {
  const { currency, fromAddress, fromPrivateKey, toAddress } = args;
  const payerPubkey = ed25519.getPublicKey(fromPrivateKey);
  const blockhash = await latestBlockhash();

  const instructions: Instruction[] = [];

  if (currency.kind === "token") {
    if (!currency.contract) throw new Error("Token sweep requires a mint address");
    const accounts = await tokenAccounts(fromAddress, currency.contract);
    let balance = 0n;
    let source = "";
    for (const a of accounts ?? []) {
      const amount = a.account?.data?.parsed?.info?.tokenAmount?.amount;
      if (a.pubkey && amount && BigInt(amount) > 0n) {
        // Sweep the first funded token account (deposit addresses have one).
        balance = BigInt(amount);
        source = a.pubkey;
        break;
      }
    }
    if (balance <= 0n || !source) throw new Error("No token balance to sweep");

    const mint = base58.decode(currency.contract);
    const owner = base58.decode(toAddress);
    const destAta = associatedTokenAddress(owner, mint);
    const destAtaB58 = base58.encode(destAta);

    let feeLamports = BASE_FEE_LAMPORTS;
    if (!(await accountExists(destAtaB58))) {
      // Creating the destination's token account costs rent, paid by us.
      feeLamports += ATA_RENT_LAMPORTS;
      instructions.push({
        programId: ATA_PROGRAM,
        accounts: [
          { pubkey: fromAddress, isSigner: true, isWritable: true }, // payer
          { pubkey: destAtaB58, isSigner: false, isWritable: true }, // new ATA
          { pubkey: toAddress, isSigner: false, isWritable: false }, // owner
          { pubkey: currency.contract, isSigner: false, isWritable: false }, // mint
          { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
          { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
        ],
        data: Uint8Array.of(1), // CreateIdempotent
      });
    }

    instructions.push({
      programId: TOKEN_PROGRAM,
      accounts: [
        { pubkey: source, isSigner: false, isWritable: true },
        { pubkey: destAtaB58, isSigner: false, isWritable: true },
        { pubkey: fromAddress, isSigner: true, isWritable: false }, // authority
      ],
      data: concatBytes(Uint8Array.of(3), u64le(balance)), // Transfer
    });

    const built = buildSignedTransaction({
      payerPubkey,
      payerKey: fromPrivateKey,
      blockhash,
      instructions,
    });
    return { wire: built.wire, amount: balance, feeLamports };
  }

  const balance = await nativeBalance(fromAddress);
  if (balance <= BASE_FEE_LAMPORTS) throw new Error("Balance too small to cover the sweep fee");
  const amount = balance - BASE_FEE_LAMPORTS;

  instructions.push({
    programId: SYSTEM_PROGRAM,
    accounts: [
      { pubkey: fromAddress, isSigner: true, isWritable: true },
      { pubkey: toAddress, isSigner: false, isWritable: true },
    ],
    data: concatBytes(u32le(2), u64le(amount)), // SystemInstruction::Transfer
  });

  const built = buildSignedTransaction({
    payerPubkey,
    payerKey: fromPrivateKey,
    blockhash,
    instructions,
  });
  return { wire: built.wire, amount, feeLamports: BASE_FEE_LAMPORTS };
}

export async function broadcastSolana(wire: Uint8Array): Promise<string> {
  const base64 = Buffer.from(wire).toString("base64");
  return rpc<string>("sendTransaction", [base64, { encoding: "base64" }]);
}

/** Returns true if confirmed, false if failed, null while still pending. */
export async function solanaConfirmed(signature: string): Promise<boolean | null> {
  try {
    const res = await rpc<{
      value?: Array<{ err?: unknown; confirmationStatus?: string } | null>;
    }>("getSignatureStatuses", [[signature]]);
    const status = res.value?.[0];
    if (!status) return null;
    if (status.err) return false;
    return status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized"
      ? true
      : null;
  } catch {
    return null;
  }
}
