# IgnisPayments — Incident Response Plan

Operational runbook for suspected security incidents, outages, or fund-handling
anomalies. Keep this accurate; it is only useful if it reflects reality.

## 1. Severity levels
| Level | Definition | Examples |
|---|---|---|
| SEV-1 | Active loss of funds, data breach, full outage | Hot-wallet compromise, DB exfiltration, gateway down |
| SEV-2 | Degraded but safe | Webhook backlog, one chain's watcher stalled, partial outage |
| SEV-3 | Minor / informational | Single failed webhook, cosmetic error, abuse spike contained |

## 2. Roles (single-operator today)
- **Incident lead:** the operator (owner of `ADMIN_PASSWORD`).
- **Comms:** same person until a second operator exists.
- Document gaps: there is currently no 24/7 on-call rotation. Do not claim one.

## 3. Detect
- Cloudflare dashboards (requests, errors, WAF) and Worker `observability`.
- `/api/health` (DB + latency) and `/api/v1/status`.
- Merchant reports via the contact channel.
- **Gap:** no structured logs / error tracker / alerting yet (FIND-OBS-01).
  Until added, detection depends on dashboards and reports.

## 4. Triage checklist
1. Confirm scope: website? API? DB? chain watcher? funds?
2. Snapshot evidence *before* changing state (logs, worker version, txids).
3. Classify severity (§1) and start a timeline log (UTC timestamps).
4. Contain (see §5). Prefer reversible actions.

## 5. Containment playbooks

### 5.1 Suspected credential / session compromise
- Rotate `APP_SECRET` (invalidates **all** signed sessions/cookies).
- Rotate `ADMIN_PASSWORD`; sign out the operator console.
- Revoke the affected merchant API key (dashboard / admin).
- Rotate `WALLET_MNEMONIC` **only** with custody review — moving funds is a
  SEP-1 decision (see §6).

### 5.2 Suspected API abuse / flood
- Tighten `API_RATE_LIMIT_PER_MIN`; rely on Cloudflare WAF/rate rules.
- Add blocking rules for offending ASNs/IPs at the edge.
- Confirm the request guard is rejecting trap paths / attack UAs.

### 5.3 Suspected webhook abuse (SSRF attempts)
- Review `WebhookDelivery.error` for "Blocked: callback URL is not a public
  http(s) endpoint." Disable the offending merchant's callback URL.
- The guard already re-checks every attempt; no code change needed to stay safe.

### 5.4 Suspected fund anomaly
- **Do not** move funds autonomously. Escalate to SEV-1 and the custody owner.
- Set `AUTO_PAYOUT_ENABLED=false` and `SWEEP_ENABLED=false` to stop automated
  outflows, and pause withdrawals from the operator console.
- Preserve txids and wallet balances as evidence.

### 5.5 Database outage / corruption
- Check Supabase status + `/api/health`.
- Circuit breaker should shed load (503) rather than hang.
- **No destructive migrations during an incident.** Restore from backup only
  with explicit approval.

## 6. Financial actions require human approval
Any change that moves or reconfigures funds (mnemonic rotation, wallet change,
manual payout, refund reversal) is **never** performed automatically during
incident response. It needs the custody owner's explicit decision and a written
record.

## 7. Communicate
- Internal: maintain the timeline log.
- External (merchants): factual updates only; no invented ETAs or uptime claims.
- Status page: reflect real probe results; do not post a green light you cannot
  evidence.

## 8. Recover & verify
1. Confirm the fix with the relevant probe (`/api/health`, checkout test, webhook
   delivery test).
2. Run `npx tsc --noEmit`, `npm test`, and a staging `npm run build`.
3. Watch webhook backlog drain (`processDueDeliveries`).

## 9. Post-incident
- Write a blameless postmortem: timeline, root cause, impact, what worked,
  action items with owners.
- Add a regression test where feasible; never disable a test to "pass".
- Update this runbook and the risk register.

## 10. Contacts (placeholders — verify before relying on them)
- Security reports / general: see `src/lib/company.ts` (currently placeholders).
- Hosting/database: Supabase + Cloudflare dashboards.
- **Do not** publish unverified emergency contacts as if they were live.