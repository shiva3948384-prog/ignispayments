// Bitcoin Cash adapter — backed by Chaingraph, a keyless GraphQL indexer of the
// BCH chain.
//
//   - tip height:  { block(order_by: { height: desc }, limit: 1) { height } }
//   - balance:     { search_output(args: { locking_bytecode_hex: "{...}" }) }
//
// `search_output` returns the *unspent* outputs paying a locking bytecode
// (scriptPubKey), so the balance is simply the sum of their satoshi values.
// Our deposit addresses are P2PKH, so the locking bytecode is
// `76a914<hash160>88ac`. Override the endpoint with BCH_CHAINGRAPH_URL.

import { base58 } from "@scure/base";
import { bytesToHex } from "@noble/hashes/utils.js";

import type { Currency } from "@/lib/currencies";
import { postJson } from "./http";
import type { BalanceReading, WatcherAdapter } from "./types";

const PAGE_SIZE = 500;

function gqlUrl(): string {
  return process.env.BCH_CHAINGRAPH_URL?.trim() || "https://gql.chaingraph.pat.mn/v1/graphql";
}

async function gql<T>(query: string): Promise<T> {
  const res = await postJson<{ data?: T; errors?: Array<{ message?: string }> }>(
    gqlUrl(),
    { query },
    { retries: 2 },
  );
  if (res.errors?.length) {
    throw new Error(`Chaingraph: ${res.errors[0].message ?? "query failed"}`);
  }
  return res.data as T;
}

/** OP_DUP OP_HASH160 <20-byte hash> OP_EQUALVERIFY OP_CHECKSIG for a legacy P2PKH address. */
export function p2pkhLockingBytecode(address: string): string {
  const bytes = base58.decode(address);
  if (bytes.length !== 25) throw new Error(`Not a base58check address: ${address}`);
  return "76a914" + bytesToHex(bytes.slice(1, 21)) + "88ac";
}

export const bchAdapter: WatcherAdapter = {
  supports: (currency) => currency.id === "BCH" && currency.kind === "coin",

  async getHeight() {
    const data = await gql<{ block: Array<{ height: string }> }>(
      `{ block(order_by: { height: desc }, limit: 1) { height } }`,
    );
    const height = Number.parseInt(data.block?.[0]?.height ?? "", 10);
    return Number.isFinite(height) ? height : null;
  },

  async getReading(_currency: Currency, address): Promise<BalanceReading> {
    // Chaingraph takes the locking bytecode as a Postgres array literal string.
    const arg = `{${p2pkhLockingBytecode(address)}}`;

    let total = 0n;
    let offset = 0;
    for (;;) {
      const data = await gql<{
        search_output: Array<{
          value_satoshis: string;
          spent_by: Array<{ outpoint_transaction_hash: string }>;
        }>;
      }>(
        `{ search_output(
             args: { locking_bytecode_hex: "${arg}" },
             limit: ${PAGE_SIZE},
             offset: ${offset},
             order_by: [ { transaction_hash: asc }, { output_index: asc } ]
           ) { value_satoshis spent_by { outpoint_transaction_hash } } }`,
      );

      const rows = data.search_output ?? [];
      for (const output of rows) {
        // Defensive: ignore anything already spent (search_output is unspent-only today).
        if (output.spent_by && output.spent_by.length > 0) continue;
        total += BigInt(output.value_satoshis);
      }
      if (rows.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }

    return { balance: total };
  },
};
