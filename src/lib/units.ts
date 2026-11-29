// Fixed-point helpers for converting between the human decimal strings a
// merchant/buyer sees and the integer "base units" used on-chain
// (wei, satoshi, sun, lamports, and token base units).
//
// We use BigInt everywhere so no precision is ever lost.

/**
 * Parse a human decimal string into integer base units.
 *
 *   parseUnits("1.5", 6)   -> 1500000n
 *   parseUnits("0.00000001", 8) -> 1n
 */
export function parseUnits(value: string | number, decimals: number): bigint {
  assertDecimals(decimals);
  const s = String(value).trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) {
    throw new Error(`Cannot parse "${value}" as a decimal number`);
  }

  const negative = s.startsWith("-");
  const body = s.replace(/^[+-]/, "");
  const [intPart, fracRaw = ""] = body.split(".");
  if (fracRaw.length > decimals) {
    throw new Error(`"${value}" has more than ${decimals} decimal places`);
  }

  const frac = fracRaw.padEnd(decimals, "0");
  const digits = (intPart + frac).replace(/^0+(?=\d)/, "");
  const magnitude = BigInt(digits === "" ? "0" : digits);
  return negative ? -magnitude : magnitude;
}

/**
 * Format integer base units back into a fixed-decimal string.
 *
 *   formatUnits(1500000n, 6) -> "1.500000"
 *   formatUnits(0n, 8)       -> "0.00000000"
 */
export function formatUnits(value: bigint, decimals: number): string {
  assertDecimals(decimals);
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const raw = magnitude.toString().padStart(decimals + 1, "0");
  const cut = raw.length - decimals;
  const intPart = raw.slice(0, cut);
  const frac = decimals > 0 ? raw.slice(cut) : "";
  const out = decimals > 0 ? `${intPart}.${frac}` : intPart;
  return negative ? `-${out}` : out;
}

function assertDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new Error(`Invalid decimals: ${decimals}`);
  }
}
