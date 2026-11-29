import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// OpenNext Cloudflare adapter configuration.
//
// Stage 1: no incremental cache (ISR/static revalidation) yet — the adapter
// falls back to in-memory behaviour, which is fine for the smoke test. R2-backed
// caching can be added later without touching application code.
export default defineCloudflareConfig({});
