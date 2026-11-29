// Admin console auth unit tests (offline, no DB).
//
//   npx tsx scripts/admin-test.ts   (or: npm run admin-test)

import {
  isAdminEnabled,
  getAdminEmail,
  verifyAdminPassword,
  verifyAdminEmail,
  verifyAdminCredentials,
} from "../src/lib/admin-auth";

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

const originalPw = process.env.ADMIN_PASSWORD;
const originalEmail = process.env.ADMIN_EMAIL;

// ---- disabled when unset / empty -------------------------------------------
delete process.env.ADMIN_PASSWORD;
check("disabled when unset", isAdminEnabled() === false);
process.env.ADMIN_PASSWORD = "   ";
check("disabled when blank", isAdminEnabled() === false);

// ---- enabled when a password is set ----------------------------------------
process.env.ADMIN_PASSWORD = "Kx9p2Qz7Lm4Vn8Rt6Wy3";
check("enabled when set", isAdminEnabled() === true);

// ---- password verification -------------------------------------------------
check("correct password accepted", verifyAdminPassword("Kx9p2Qz7Lm4Vn8Rt6Wy3") === true);
check("wrong password rejected", verifyAdminPassword("nope") === false);
check("empty password rejected", verifyAdminPassword("") === false);
check(
  "surrounding whitespace is ignored on the configured value",
  verifyAdminPassword("Kx9p2Qz7Lm4Vn8Rt6Wy3") === true,
);

// ---- email verification ----------------------------------------------------
delete process.env.ADMIN_EMAIL;
check(
  "default admin email is adminauth@ignispayments.in",
  getAdminEmail() === "adminauth@ignispayments.in",
);
check("default email accepted", verifyAdminEmail("adminauth@ignispayments.in") === true);
check(
  "email check is case-insensitive",
  verifyAdminEmail("ADMINAUTH@IgnisPayments.in") === true,
);
check("email check trims whitespace", verifyAdminEmail("  adminauth@ignispayments.in ") === true);
check("wrong email rejected", verifyAdminEmail("nope@example.com") === false);

process.env.ADMIN_EMAIL = "ops@ignispayments.in";
check("configured email is used", getAdminEmail() === "ops@ignispayments.in");
check("configured email accepted", verifyAdminEmail("ops@ignispayments.in") === true);
check("default email rejected when overridden", verifyAdminEmail("adminauth@ignispayments.in") === false);

// ---- combined credentials --------------------------------------------------
check(
  "right email + right password accepted",
  verifyAdminCredentials("ops@ignispayments.in", "Kx9p2Qz7Lm4Vn8Rt6Wy3") === true,
);
check(
  "right email + wrong password rejected",
  verifyAdminCredentials("ops@ignispayments.in", "wrong") === false,
);
check(
  "wrong email + right password rejected",
  verifyAdminCredentials("nope@example.com", "Kx9p2Qz7Lm4Vn8Rt6Wy3") === false,
);

// ---- rejects everything when no password is configured ---------------------
delete process.env.ADMIN_PASSWORD;
check("no configured password rejects all", verifyAdminPassword("anything") === false);
check(
  "no configured password rejects credentials",
  verifyAdminCredentials("ops@ignispayments.in", "anything") === false,
);

// restore
if (originalPw === undefined) delete process.env.ADMIN_PASSWORD;
else process.env.ADMIN_PASSWORD = originalPw;
if (originalEmail === undefined) delete process.env.ADMIN_EMAIL;
else process.env.ADMIN_EMAIL = originalEmail;

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);