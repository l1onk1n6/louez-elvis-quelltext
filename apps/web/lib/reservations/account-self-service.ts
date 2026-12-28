import "server-only";

import { and, asc, eq, gt, inArray, isNotNull, or } from "drizzle-orm";

import { customerRentalSelfService, customers, db, products } from "@louez/db";

import { decryptCustomerDocument, hashCustomerIntakeToken } from "@/lib/customer-intake/security";

const rental = customerRentalSelfService;

function accountRentalFilter(storeId: string, customerId: string) {
  return and(
    eq(rental.storeId, storeId),
    eq(rental.customerId, customerId),
    gt(rental.tokenExpiresAt, new Date()),
    isNotNull(rental.tokenEncrypted),
    isNotNull(rental.tokenIv),
    or(
      inArray(rental.status, ["awaiting_pickup", "active", "extension_processing"]),
      and(
        eq(rental.status, "awaiting_customer"),
        or(eq(customers.isRegularCustomer, true), eq(rental.segmentKind, "extension")),
      ),
    ),
  );
}

export function listAccountSelfServiceRentals(storeId: string, customerId: string) {
  return db.select({
    id: rental.id,
    startDate: rental.startDate,
    endDate: rental.endDate,
    productName: products.name,
  }).from(rental)
    .innerJoin(customers, and(eq(customers.id, rental.customerId), eq(customers.storeId, storeId)))
    .innerJoin(products, and(eq(products.id, rental.productId), eq(products.storeId, storeId)))
    .where(accountRentalFilter(storeId, customerId))
    .orderBy(asc(rental.startDate), asc(rental.createdAt));
}

export async function getAccountSelfServiceToken(storeId: string, customerId: string, rentalId: string) {
  const [row] = await db.select({
    tokenEncrypted: rental.tokenEncrypted,
    tokenIv: rental.tokenIv,
    tokenHash: rental.tokenHash,
  }).from(rental)
    .innerJoin(customers, and(eq(customers.id, rental.customerId), eq(customers.storeId, storeId)))
    .where(and(accountRentalFilter(storeId, customerId), eq(rental.id, rentalId)))
    .limit(1);

  if (!row?.tokenEncrypted || !row.tokenIv) return null;
  try {
    const token = decryptCustomerDocument(row.tokenEncrypted, row.tokenIv).toString("utf8");
    return /^[A-Za-z0-9_-]{40,100}$/.test(token) && hashCustomerIntakeToken(token) === row.tokenHash
      ? token
      : null;
  } catch {
    return null;
  }
}
