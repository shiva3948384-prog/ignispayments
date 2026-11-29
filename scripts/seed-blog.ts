// Publish the starter blog articles (idempotent).
//
//   npm run blog:seed
//
// Each article's body lives in scripts/blog-seed/*.md. Re-running skips posts
// whose slug already exists, so it is safe to run after every deploy.

import { readFileSync } from "node:fs";
import path from "node:path";

import { createPost, listAllPosts } from "../src/lib/blog";
import { uploadMedia } from "../src/lib/supabase-storage";

type SeedPost = {
  file: string;
  slug: string;
  title: string;
  excerpt: string;
  seoTitle: string;
  seoDescription: string;
  tags: string;
  /** Optional cover image, uploaded to the public blog-media bucket. */
  cover?: { file: string; key: string; type: string };
};

const POSTS: SeedPost[] = [
  {
    file: "accept-crypto-payments.md",
    slug: "how-to-accept-crypto-payments",
    title: "How to Accept Crypto Payments in 2026",
    excerpt:
      "Accepting crypto no longer means running a node or holding volatile coins. Here is the practical 2026 playbook, from checkout to settled USDT.",
    seoTitle: "How to Accept Crypto Payments in 2026: A Practical Guide",
    seoDescription:
      "A practical guide to accepting Bitcoin, Ethereum and USDT online, settling in USDT-BEP20, and the fees, security checks and API you need.",
    tags: "crypto payments, payment gateway, USDT, BEP20",
  },
  {
    file: "usdt-bep20-vs-erc20.md",
    slug: "usdt-bep20-vs-erc20",
    title: "USDT-BEP20 vs ERC-20: Which Network Should You Settle On?",
    excerpt:
      "The same stablecoin lives on several networks, but they do not cost the same to move. Here is how to choose a settlement rail.",
    seoTitle: "USDT-BEP20 vs ERC-20 vs TRC-20: Choosing a Settlement Network",
    seoDescription:
      "BEP20, ERC-20 and TRC-20 all move USDT. Compare fees, speed and support, and see why low-cost merchant settlement usually lands on BNB Smart Chain.",
    tags: "USDT, BEP20, ERC20, settlement",
  },
  {
    file: "crypto-payment-gateway-fees.md",
    slug: "crypto-payment-gateway-fees",
    title: "Crypto Payment Gateway Fees Explained: Gas, Swap and Withdrawal",
    excerpt:
      "Most providers hide the cost in the exchange rate. Here is the full fee model, with real numbers.",
    seoTitle: "Crypto Payment Gateway Fees Explained (Gas, Swap, Withdrawal)",
    seoDescription:
      "What you really pay to accept crypto: network gas, swap spread and withdrawal commission, with a worked example and ways to keep fees near zero.",
    tags: "fees, payment gateway, USDT, BEP20",
  },
  {
    file: "accept-bitcoin-ethereum-one-api.md",
    slug: "accept-bitcoin-ethereum-one-api",
    title: "Accepting Bitcoin and Ethereum Payments with One API",
    excerpt:
      "One request creates a payment, one signed webhook confirms it. A complete integration walkthrough from key to payout.",
    seoTitle: "Accept Bitcoin and Ethereum Payments with One API",
    seoDescription:
      "Create a payment, redirect the buyer, verify the HMAC-signed webhook and settle in USDT-BEP20. A complete integration walkthrough.",
    tags: "API, Bitcoin, Ethereum, webhooks",
  },
  {
    file: "nowpayments-vs-ignispayments.md",
    slug: "nowpayments-vs-ignispayments",
    title:
      "NOWPayments vs IgnisPayments: A 2026 Crypto Payment Gateway Comparison",
    excerpt:
      "An honest, point-by-point comparison of NOWPayments and IgnisPayments: fees, coin coverage, USDT-BEP20 settlement, payouts and API. Third-party details can change — always confirm them on the provider's own site.",
    seoTitle: "NOWPayments vs IgnisPayments: A 2026 Comparison",
    seoDescription:
      "Compare NOWPayments and IgnisPayments on fees, coin coverage, USDT-BEP20 settlement, payouts and API for crypto businesses in 2026. How each one is positioned.",
    tags:
      "NOWPayments, IgnisPayments, crypto payment gateway, comparison, USDT, BEP20, fees",
    cover: {
      file: "assets/nowpayments-vs-ignispayments.png",
      key: "covers/nowpayments-vs-ignispayments.png",
      type: "image/png",
    },
  },
];

async function main() {
  const dir = path.resolve("scripts/blog-seed");
  const existing = await listAllPosts();
  const have = new Set(existing.map((p) => p.slug));

  for (const post of POSTS) {
    if (have.has(post.slug)) {
      console.log(`skip   ${post.slug} (already exists)`);
      continue;
    }
    const content = readFileSync(path.join(dir, post.file), "utf8");
    let coverImage: string | null = null;
    if (post.cover) {
      const bytes = readFileSync(path.join(dir, post.cover.file));
      coverImage = await uploadMedia(post.cover.key, bytes, post.cover.type);
      console.log(`cover  ${post.slug} -> ${coverImage}`);
    }
    const created = await createPost({
      slug: post.slug,
      title: post.title,
      excerpt: post.excerpt,
      content,
      coverImage,
      tags: post.tags,
      author: "IgnisPayments",
      status: "published",
      seoTitle: post.seoTitle,
      seoDescription: post.seoDescription,
    });
    console.log(`create ${created.slug}`);
  }
}

main().catch((e) => {
  console.error("blog seed failed:", e);
  process.exit(1);
});