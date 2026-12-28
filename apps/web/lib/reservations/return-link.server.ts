import "server-only";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

import {
  categories,
  customerRentalSelfService,
  db,
  inspectionItems,
  inspections,
  productUnits,
  products,
  reservationActivity,
  reservationItemUnits,
  reservationItems,
  reservationReturnLinks,
  reservations,
  stores,
} from "@louez/db";

import {
  createCustomerIntakeToken,
  decryptCustomerDocument,
  encryptCustomerDocument,
  hashCustomerIntakeToken,
} from "@/lib/customer-intake/security";
import { isValidStoreSlugInput } from "@/lib/reservations/self-service-store-scope";
import { getStorefrontUrl } from "@/lib/storefront-url";

import {
  buildReturnForm,
  isReturnLinkTokenShape,
  isReturnLinkUsable,
  returnLinkExpiresAt,
  returnLinkPath,
  type ReturnForm,
  type ReturnFormRefusal,
} from "./return-link-model";

type Reader = Pick<typeof db, "select">;

/**
 * Elvis (elvis.19): die Links der Rueckgabe durch den Kunden. Token wie die Kundenlinks der
 * Selbstmiete und der Schnellmiete (createCustomerIntakeToken: 32 Zufallsbytes, gespeichert
 * nur als SHA-256, dazu eine verschluesselte Kopie fuer «Link kopieren»). Je Reservierung
 * hoechstens ein gueltiger Link: ein neuer zieht die alten zurueck.
 */

/** Das Formular einer Buchung: Positionen, Einheiten, Stand der Abholung. */
export async function loadReturnForm(
  reader: Reader,
  storeId: string,
  reservationId: string,
): Promise<ReturnForm | { refused: ReturnFormRefusal }> {
  const items = await reader
    .select({
      id: reservationItems.id,
      quantity: reservationItems.quantity,
      productName: products.name,
      categoryName: categories.name,
    })
    .from(reservationItems)
    .innerJoin(reservations, eq(reservations.id, reservationItems.reservationId))
    .innerJoin(products, eq(products.id, reservationItems.productId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(eq(reservationItems.reservationId, reservationId), eq(reservations.storeId, storeId)))
    .orderBy(reservationItems.id);
  const assigned = items.length
    ? await reader
        .select({
          reservationItemId: reservationItemUnits.reservationItemId,
          productUnitId: productUnits.id,
          identifier: productUnits.identifier,
        })
        .from(reservationItemUnits)
        .innerJoin(productUnits, eq(productUnits.id, reservationItemUnits.productUnitId))
        .where(inArray(reservationItemUnits.reservationItemId, items.map((item) => item.id)))
        .orderBy(productUnits.identifier)
    : [];
  const assignedUnitsByItemId = new Map<string, Array<{ productUnitId: string; identifier: string }>>();
  for (const unit of assigned) {
    const list = assignedUnitsByItemId.get(unit.reservationItemId) ?? [];
    list.push({ productUnitId: unit.productUnitId, identifier: unit.identifier });
    assignedUnitsByItemId.set(unit.reservationItemId, list);
  }

  // Das Abholprotokoll (abgeschlossen oder unterschrieben): Kilometerstand und je Zeile die
  // Betriebsstunden, gegen die createInspection die Rueckgabe prueft.
  const [departure] = await reader
    .select({ id: inspections.id, odometerKm: inspections.odometerKm })
    .from(inspections)
    .where(
      and(
        eq(inspections.reservationId, reservationId),
        eq(inspections.storeId, storeId),
        eq(inspections.type, "departure"),
        inArray(inspections.status, ["completed", "signed"]),
      ),
    )
    .limit(1);
  const pickupOperatingHoursByLine = new Map<string, number>();
  if (departure) {
    const rows = await reader
      .select({
        reservationItemId: inspectionItems.reservationItemId,
        productUnitId: inspectionItems.productUnitId,
        operatingHours: inspectionItems.operatingHours,
      })
      .from(inspectionItems)
      .where(eq(inspectionItems.inspectionId, departure.id));
    for (const row of rows) {
      if (row.operatingHours == null) continue;
      const key = row.productUnitId ? `${row.reservationItemId}-${row.productUnitId}` : row.reservationItemId;
      pickupOperatingHoursByLine.set(key, Number(row.operatingHours));
    }
  }
  return buildReturnForm({
    items,
    assignedUnitsByItemId,
    pickupOdometerKm: departure?.odometerKm ?? null,
    pickupOperatingHoursByLine,
  });
}

/** Gehoert die Buchung zu einer Selbstmiete? Die hat ihre eigene Rueckgabe auf dem Kundenlink. */
export async function isSelfServiceReservation(
  reader: Reader,
  storeId: string,
  reservationId: string,
): Promise<boolean> {
  const [row] = await reader
    .select({ id: customerRentalSelfService.id })
    .from(customerRentalSelfService)
    .where(
      and(
        eq(customerRentalSelfService.storeId, storeId),
        eq(customerRentalSelfService.reservationId, reservationId),
      ),
    )
    .limit(1);
  return row !== undefined;
}

export type ReturnLinkStatus = {
  /** Ein gueltiger Link liegt vor. */
  active: { expiresAt: Date; sentAt: Date | null; sentTo: string | null; createdAt: Date } | null;
  /** Der Kunde hat die Rueckgabe ueber einen Link erfasst. */
  usedAt: Date | null;
};

/** Was die Buchungsseite ueber die Links zeigt -- nie das Token. */
export async function getReturnLinkStatus(
  reader: Reader,
  storeId: string,
  reservationId: string,
  now: Date = new Date(),
): Promise<ReturnLinkStatus> {
  const rows = await reader
    .select({
      expiresAt: reservationReturnLinks.expiresAt,
      revokedAt: reservationReturnLinks.revokedAt,
      usedAt: reservationReturnLinks.usedAt,
      sentAt: reservationReturnLinks.sentAt,
      sentTo: reservationReturnLinks.sentTo,
      createdAt: reservationReturnLinks.createdAt,
    })
    .from(reservationReturnLinks)
    .where(
      and(
        eq(reservationReturnLinks.storeId, storeId),
        eq(reservationReturnLinks.reservationId, reservationId),
      ),
    );
  const usable = rows
    .filter((row) => isReturnLinkUsable(row, now))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const used = rows.find((row) => row.usedAt);
  return {
    active: usable
      ? { expiresAt: usable.expiresAt, sentAt: usable.sentAt, sentTo: usable.sentTo, createdAt: usable.createdAt }
      : null,
    usedAt: used?.usedAt ?? null,
  };
}

export type IssueReturnLinkError =
  | "notFound"
  | "notOngoing"
  | "selfService"
  | ReturnFormRefusal;

/**
 * Gibt den Link einer laufenden Buchung: den gueltigen, falls `reuse` und einer vorliegt
 * (dessen verschluesselte Kopie lesbar ist), sonst einen neuen -- der zieht alle alten
 * zurueck. Unter der Zeilensperre der Buchung, damit zwei Klicks nicht zwei Links ergeben.
 */
export async function issueReturnLink(input: {
  storeId: string;
  reservationId: string;
  userId: string | null;
  reuse: boolean;
  now?: Date;
}): Promise<
  | { ok: true; linkId: string; token: string; url: string; expiresAt: Date; created: boolean }
  | { ok: false; error: IssueReturnLinkError }
> {
  const now = input.now ?? new Date();
  const { storeId, reservationId } = input;
  const [store] = await db.select({ slug: stores.slug }).from(stores).where(eq(stores.id, storeId)).limit(1);
  if (!store) return { ok: false, error: "notFound" };
  if (await isSelfServiceReservation(db, storeId, reservationId)) return { ok: false, error: "selfService" };
  const form = await loadReturnForm(db, storeId, reservationId);
  if ("refused" in form) return { ok: false, error: form.refused };

  return db.transaction(
    async (tx) => {
      const [reservation] = await tx
        .select({ status: reservations.status, endDate: reservations.endDate })
        .from(reservations)
        .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)))
        .for("update");
      if (!reservation) return { ok: false as const, error: "notFound" as const };
      if (reservation.status !== "ongoing") return { ok: false as const, error: "notOngoing" as const };

      const existing = await tx
        .select()
        .from(reservationReturnLinks)
        .where(
          and(
            eq(reservationReturnLinks.storeId, storeId),
            eq(reservationReturnLinks.reservationId, reservationId),
            isNull(reservationReturnLinks.revokedAt),
            isNull(reservationReturnLinks.usedAt),
          ),
        )
        .for("update");
      if (input.reuse) {
        const usable = existing
          .filter((row) => isReturnLinkUsable(row, now))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
        if (usable?.tokenEncrypted && usable.tokenIv) {
          try {
            const token = decryptCustomerDocument(usable.tokenEncrypted, usable.tokenIv).toString("utf8");
            if (isReturnLinkTokenShape(token) && hashCustomerIntakeToken(token) === usable.tokenHash) {
              return {
                ok: true as const,
                linkId: usable.id,
                token,
                url: getStorefrontUrl(store.slug, returnLinkPath(token)),
                expiresAt: usable.expiresAt,
                created: false,
              };
            }
          } catch {
            // Unlesbare Kopie: unten ein neuer Link.
          }
        }
      }

      if (existing.length > 0) {
        await tx
          .update(reservationReturnLinks)
          .set({ revokedAt: now, updatedAt: now })
          .where(inArray(reservationReturnLinks.id, existing.map((row) => row.id)));
      }
      const fresh = createCustomerIntakeToken();
      const encrypted = encryptCustomerDocument(Buffer.from(fresh.token, "utf8"));
      const linkId = nanoid();
      const expiresAt = returnLinkExpiresAt(reservation.endDate, now);
      await tx.insert(reservationReturnLinks).values({
        id: linkId,
        storeId,
        reservationId,
        tokenHash: fresh.hash,
        tokenEncrypted: encrypted.encrypted,
        tokenIv: encrypted.iv,
        expiresAt,
        createdByUserId: input.userId,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(reservationActivity).values({
        reservationId,
        activityType: "access_link_sent",
        userId: input.userId,
        description:
          existing.length > 0
            ? "Neuer Rückgabe-Link erstellt (der bisherige gilt nicht mehr)"
            : "Rückgabe-Link erstellt",
        metadata: { kind: "return_link_created", linkId, expiresAt: expiresAt.toISOString(), revokedLinks: existing.length },
      });
      return {
        ok: true as const,
        linkId,
        token: fresh.token,
        url: getStorefrontUrl(store.slug, returnLinkPath(fresh.token)),
        expiresAt,
        created: true,
      };
    },
    { isolationLevel: "read committed" },
  );
}

/** Zieht alle offenen Links einer Buchung zurueck; gibt die Zahl zurueck. */
export async function revokeReturnLinks(input: {
  storeId: string;
  reservationId: string;
  userId: string | null;
  now?: Date;
}): Promise<number> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const open = await tx
      .select({ id: reservationReturnLinks.id })
      .from(reservationReturnLinks)
      .where(
        and(
          eq(reservationReturnLinks.storeId, input.storeId),
          eq(reservationReturnLinks.reservationId, input.reservationId),
          isNull(reservationReturnLinks.revokedAt),
          isNull(reservationReturnLinks.usedAt),
        ),
      )
      .for("update");
    if (open.length === 0) return 0;
    await tx
      .update(reservationReturnLinks)
      .set({ revokedAt: now, updatedAt: now })
      .where(inArray(reservationReturnLinks.id, open.map((row) => row.id)));
    await tx.insert(reservationActivity).values({
      reservationId: input.reservationId,
      activityType: "modified",
      userId: input.userId,
      description: "Rückgabe-Link zurückgezogen",
      metadata: { kind: "return_link_revoked", revokedLinks: open.length },
    });
    return open.length;
  });
}

/** Vermerkt den Versand am Link und im Verlauf. */
export async function recordReturnLinkSent(input: {
  storeId: string;
  reservationId: string;
  linkId: string;
  userId: string | null;
  to: string;
  now?: Date;
}): Promise<void> {
  const now = input.now ?? new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(reservationReturnLinks)
      .set({ sentAt: now, sentTo: input.to.slice(0, 255), updatedAt: now })
      .where(and(eq(reservationReturnLinks.id, input.linkId), eq(reservationReturnLinks.storeId, input.storeId)));
    await tx.insert(reservationActivity).values({
      reservationId: input.reservationId,
      activityType: "access_link_sent",
      userId: input.userId,
      description: `Rückgabe-Link per E-Mail an ${input.to} gesendet`,
      metadata: { kind: "return_link_sent", linkId: input.linkId },
    });
  });
}

export type ResolvedReturnLink = {
  link: typeof reservationReturnLinks.$inferSelect;
  store: { id: string; slug: string; name: string };
};

/**
 * Der Link zum Token unter dem Laden aus dem Pfad -- nur gueltige (nicht benutzt, nicht
 * zurueckgezogen, nicht abgelaufen). Ein fremdes Kuerzel findet nichts (wie die Selbstmiete,
 * self-service-store-scope).
 */
export async function resolveReturnLink(
  storeSlug: string,
  token: string,
  reader: Reader = db,
): Promise<ResolvedReturnLink | { invalid: "format" | "store" | "unknown" | "used" | "revoked" | "expired" }> {
  if (!isReturnLinkTokenShape(token)) return { invalid: "format" };
  if (!isValidStoreSlugInput(storeSlug)) return { invalid: "store" };
  const [store] = await reader
    .select({ id: stores.id, slug: stores.slug, name: stores.name })
    .from(stores)
    .where(eq(stores.slug, storeSlug))
    .limit(1);
  if (!store) return { invalid: "store" };
  const [link] = await reader
    .select()
    .from(reservationReturnLinks)
    .where(
      and(
        eq(reservationReturnLinks.tokenHash, hashCustomerIntakeToken(token)),
        eq(reservationReturnLinks.storeId, store.id),
      ),
    )
    .limit(1);
  if (!link) return { invalid: "unknown" };
  if (link.usedAt) return { invalid: "used" };
  if (link.revokedAt) return { invalid: "revoked" };
  if (link.expiresAt.getTime() <= Date.now()) return { invalid: "expired" };
  return { link, store };
}

/** Die Abfrage-Bedingung «noch gueltig» fuer die Sperre im Abschluss. */
export const usableReturnLinkCondition = (linkId: string) =>
  and(
    eq(reservationReturnLinks.id, linkId),
    isNull(reservationReturnLinks.usedAt),
    isNull(reservationReturnLinks.revokedAt),
    sql`${reservationReturnLinks.expiresAt} > NOW()`,
  );
