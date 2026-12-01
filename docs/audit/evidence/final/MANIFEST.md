# Final evidence manifest

Generated: 2026-12-01T16:09:28.976Z
Node v24.14.0 on win32

| File | Command | Bytes | SHA-256 |
|---|---|---|---|
| `typecheck.txt` | `npm run typecheck` | 102 | `c4053f05054d4a66ab99a63b76e8e4a6c0711c9523046a9f35d6b9e18c1555db` |
| `npm-test.txt` | `npm test` | 52792 | `8f38c1950f5e8ef48b92d720c20435964d9de65ec9090e13be9b6b82a3a07e7a` |
| `test-audit.txt` | `npm run test:audit` | 37396 | `59ae19d6c7948e934fc90a9e8948528bdc56a996d63f6d3df7aa6a7cc94e97ba` |
| `postgres-test.txt` | `npm run postgres-test` | 2266 | `6637b079a45edddc127780d9acb289d2ced7c8e6baec9af1334de875b9c7db1b` |
| `postgres-round3.txt` | `npm run test:postgres:round3` | 7440 | `bfcd341161d4c31a87f67ab5fa1d8eb711894c5788224d39f9bd948d78c758f0` |
| `build.txt` | `npm run build` | 9181 | `9b3620e7a4ee4bde26ec805cd300f1352df8ed2f874bc50f249fdb488eeae1f9` |
| `cf-build.txt` | `npm run cf:build` | 11398 | `125cfaafa30835355e8aa265f41bbc0c4ca9e2ddcae4698b9d704cfa1e1d5b2d` |
| `browser-e2e.txt` | `npm run e2e:browser` | 11323 | `fb3e1a54a2fcb968135c4e9f04872470fa225319e1bb311338b3e9dc650be4f4` |
| `npm-audit.json` | `npm audit --omit=dev --json` | 3623 | `954972456b2d63d7b582a5bf1e981ea96827e892175b90f478c5f469735b6637` |
| `deploy-safe.txt` | `npm run cf:deploy (production-safe branch)` | 14190 | `ea912a02b8d55e4ead00b5a51b2743a05c30458bf8f8da4721b806ad83f32716` |
| `postgres-round3-evidence.json` | `npm run test:postgres:round3 (side-effect)` | 677 | `0de93a161951e72ee56472a5c6acf32e6fcedb83d44fa03f247a77c49cae24fc` |

Verify every entry with `node scripts/audit/verify-evidence.mjs`.
