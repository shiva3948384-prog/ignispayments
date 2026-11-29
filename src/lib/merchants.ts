import { prisma } from "./db";
import { hashPassword, verifyPassword } from "./crypto";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type MerchantPublic = {
  id: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
};

export async function registerMerchant(
  email: string,
  password: string,
  name: string,
): Promise<MerchantPublic> {
  const normalized = email.trim().toLowerCase();
  const storeName = name.trim();
  if (!storeName) throw new Error("NAME_REQUIRED");

  const existing = await prisma.merchant.findUnique({
    where: { email: normalized },
  });
  if (existing) throw new Error("EMAIL_TAKEN");

  const merchant = await prisma.merchant.create({
    data: {
      email: normalized,
      passwordHash: await hashPassword(password),
      name: storeName,
      // New merchants must confirm their email before they can create payments.
      emailVerified: false,
    },
    select: { id: true, email: true, name: true, emailVerified: true, twoFactorEnabled: true },
  });
  return merchant;
}

export async function authenticateMerchant(
  email: string,
  password: string,
): Promise<MerchantPublic | null> {
  const normalized = email.trim().toLowerCase();
  const merchant = await prisma.merchant.findUnique({
    where: { email: normalized },
  });
  if (!merchant) return null;
  if (!(await verifyPassword(password, merchant.passwordHash))) return null;
  return {
    id: merchant.id,
    email: merchant.email,
    name: merchant.name,
    emailVerified: merchant.emailVerified,
    twoFactorEnabled: merchant.twoFactorEnabled,
  };
}
