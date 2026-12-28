import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { FilesError } from "files-sdk";
import { nanoid } from "nanoid";

import {
  changeReservationStatus,
  customers,
  db,
  inspectionItems,
  inspectionPhotos,
  inspections,
  isReservationChangeBusyError,
  reservationActivity,
  reservationItems,
  reservationReturnLinks,
  reservations,
  runReservationOnlyChange,
  stores,
} from "@louez/db";

import { log } from "@/lib/evlog";
import { formatStoreDateTime, sendCustomerReturnEmails } from "@/lib/email/return-link";
import { dispatchNotification } from "@/lib/notifications/dispatcher";
import { getInspectionReportPdfBuffer } from "@/lib/pdf/generate-inspection";
import {
  customerProtocolPhotoBytes,
  isValidSignaturePng,
  MAX_CUSTOMER_PROTOCOL_PHOTO_BYTES,
  validProtocolPhotos,
  type CustomerProtocolPhoto,
} from "@/lib/reservations/customer-protocol-photos";
import { isOperatingHours } from "@/lib/reservations/inspection-evidence";
import { validateOdometerAgainstPreviousReturn } from "@/lib/reservations/odometer";
import { checkReturnOdometer } from "@/lib/reservations/odometer-rules";
import {
  issueReturnChargeInvoice,
  lateReturnActivityMetadata,
  planReturnCharges,
  writeReturnCharges,
} from "@/lib/reservations/return-charges";
import { getImageFiles } from "@/lib/storage/files";
import { deleteImageUnlessReferenced } from "@/lib/uploads/image-references";

import {
  CUSTOMER_RETURN_LINK_LABEL,
  CUSTOMER_RETURN_LINK_SOURCE,
  type ReturnForm,
} from "./return-link-model";
import {
  isSelfServiceReservation,
  loadReturnForm,
  resolveReturnLink,
  usableReturnLinkCondition,
} from "./return-link.server";

/**
 * Elvis (elvis.19, Stefan 28.12.2026): «Der Kunde sollte seine Rueckgabe auch selber machen
 * koennen … Es kann vorkommen, dass er nicht da ist.»
 *
 * Der Kunde erfasst ueber seinen Link dasselbe Rueckgabeprotokoll, das Elvis im Dashboard
 * erfasst: eine `inspections`-Zeile vom Typ `return` mit Positionen und Fotos (im Bildspeicher
 * unter `<Laden>/inspections/`, wie der Assistent sie hochlaedt), Kilometerstand, Mehrkilometer
 * und Verspaetung aus derselben Rechnung (return-charges), unterschrieben. Danach wechselt die
 * Buchung auf «abgeschlossen» -- ueber denselben Statuswechsel wie im Laden
 * (changeReservationStatus, Akteur `customer`, Rueckgabezeit = Abschicken). Die Kaution gibt
 * weiterhin Elvis frei.
 */

export type CustomerReturnInput = {
  odometerKm?: number;
  returnAddress: string;
  returnLatitude: number | null;
  returnLongitude: number | null;
  signature: string;
  damage: "none" | "documented";
  damageDescription: string;
  sections: Array<{ key: string; operatingHours?: number; photos: CustomerProtocolPhoto[] }>;
};

export type CustomerReturnResult =
  | { success: true; excessKm: number; mileageAmount: number; lateDays: number; lateAmount: number }
  | { error: string };

const LINK_INVALID = "Dieser Link ist abgelaufen, wurde zurückgezogen oder bereits verwendet.";

type Validated = {
  odometerKm: number | null;
  returnAddress: string;
  returnLatitude: number | null;
  returnLongitude: number | null;
  damageDescription: string | null;
  sections: Array<{
    key: string;
    reservationItemId: string;
    productUnitId: string | null;
    title: string;
    operatingHours: number | null;
    photos: CustomerProtocolPhoto[];
  }>;
};

/** Prueft die Eingabe gegen das Formular der Buchung; Fehlertexte fuer den Kunden. */
export function validateCustomerReturnInput(
  form: ReturnForm,
  input: CustomerReturnInput,
): Validated | { error: string } {
  if (!isValidSignaturePng(input.signature)) return { error: "Bitte unterschreiben Sie das Rückgabeprotokoll." };
  const returnAddress = typeof input.returnAddress === "string" ? input.returnAddress.trim() : "";
  if (!returnAddress || returnAddress.length > 500) return { error: "Bitte geben Sie den tatsächlichen Rückgabeort an." };
  const returnLatitude =
    typeof input.returnLatitude === "number" && Number.isFinite(input.returnLatitude) && Math.abs(input.returnLatitude) <= 90
      ? input.returnLatitude
      : null;
  const returnLongitude =
    typeof input.returnLongitude === "number" && Number.isFinite(input.returnLongitude) && Math.abs(input.returnLongitude) <= 180
      ? input.returnLongitude
      : null;
  if (input.damage !== "none" && input.damage !== "documented") return { error: "Bitte geben Sie den Rückgabezustand an." };
  const damageDescription = typeof input.damageDescription === "string" ? input.damageDescription.trim() : "";
  if (input.damage === "documented" && !damageDescription) return { error: "Bitte beschreiben Sie den Schaden." };
  if (damageDescription.length > 2000) return { error: "Die Schadensbeschreibung ist zu lang." };
  if (!Array.isArray(input.sections)) return { error: "Ungültige Rückgabefotos." };
  if (customerProtocolPhotoBytes(input.sections) > MAX_CUSTOMER_PROTOCOL_PHOTO_BYTES) {
    return { error: "Die Rückgabefotos sind zusammen zu gross. Bitte verwenden Sie andere Aufnahmen." };
  }

  let odometerKm: number | null = null;
  if (form.requiresOdometer) {
    const value = input.odometerKm;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      return { error: "Bitte geben Sie den Kilometerstand bei der Rückgabe ein." };
    }
    if (!checkReturnOdometer({ returnOdometerKm: value, departureOdometerKm: form.pickupOdometerKm }).valid) {
      return {
        error: `Der Kilometerstand darf nicht niedriger sein als bei der Abholung (${form.pickupOdometerKm?.toLocaleString("de-CH")} km).`,
      };
    }
    odometerKm = value;
  }

  const byKey = new Map(input.sections.map((section) => [section?.key, section]));
  if (byKey.size !== input.sections.length || input.sections.length !== form.sections.length) {
    return { error: "Das Formular ist nicht mehr aktuell. Bitte laden Sie die Seite neu." };
  }
  const sections: Validated["sections"] = [];
  for (const section of form.sections) {
    const sent = byKey.get(section.key);
    if (!sent) return { error: "Das Formular ist nicht mehr aktuell. Bitte laden Sie die Seite neu." };
    const metered = section.kind === "metered";
    const accessory = section.kind === "accessory";
    if (!validProtocolPhotos(sent.photos, metered, true, accessory)) {
      return {
        error: metered
          ? `Bitte laden Sie ein gültiges Foto der Betriebsstundenanzeige hoch (${section.title}).`
          : accessory
            ? `Ungültige Fotos (${section.title}).`
            : `Bitte laden Sie die fünf vorgeschriebenen Rückgabefotos hoch (${section.title}).`,
      };
    }
    let operatingHours: number | null = null;
    if (metered) {
      if (!isOperatingHours(sent.operatingHours)) {
        return { error: `Bitte geben Sie einen gültigen Betriebsstundenstand ein (${section.title}).` };
      }
      if (section.pickupOperatingHours !== null && sent.operatingHours < section.pickupOperatingHours) {
        return {
          error: `Die Betriebsstunden bei Rückgabe müssen mindestens dem Abholstand von ${section.pickupOperatingHours.toLocaleString("de-CH")} h entsprechen (${section.title}).`,
        };
      }
      operatingHours = sent.operatingHours;
    }
    sections.push({
      key: section.key,
      reservationItemId: section.reservationItemId,
      productUnitId: section.productUnitId,
      title: section.title,
      operatingHours,
      photos: sent.photos,
    });
  }
  return {
    odometerKm,
    returnAddress,
    returnLatitude,
    returnLongitude,
    damageDescription: input.damage === "documented" ? damageDescription : null,
    sections,
  };
}

const EXTENSION: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp" };

/** Laedt ein Foto in den Bildspeicher des Ladens (wie der Assistent) und gibt Schluessel und URL. */
async function storePhoto(storeId: string, photo: CustomerProtocolPhoto) {
  const match = /^data:image\/(jpeg|png|webp);base64,(.+)$/i.exec(photo.dataUrl)!;
  const type = match[1]!.toLowerCase();
  const key = `${storeId}/inspections/${nanoid()}.${EXTENSION[type]}`;
  await getImageFiles().upload(key, Buffer.from(match[2]!, "base64"), { contentType: `image/${type}` });
  return { key, url: await getImageFiles().url(key), caption: photo.caption };
}

async function removeFiles(storeId: string, keys: string[]) {
  for (const key of keys) {
    try {
      await deleteImageUnlessReferenced(key, { kind: "inspection", storeId }, () => getImageFiles().delete(key));
    } catch (error) {
      if (!(error instanceof FilesError && error.code === "NotFound")) {
        log.warn({
          inspectionPhoto: { event: "customer_return_file_delete_failed" },
          error: { name: error instanceof Error ? error.name : "UnknownError" },
        });
      }
    }
  }
}

class ReturnRefused extends Error {}

export async function submitCustomerReturn(
  storeSlug: string,
  token: string,
  input: CustomerReturnInput,
): Promise<CustomerReturnResult> {
  const resolved = await resolveReturnLink(storeSlug, token);
  if ("invalid" in resolved) return { error: LINK_INVALID };
  const { link, store } = resolved;
  const reservationId = link.reservationId;
  const storeId = store.id;

  const [reservation] = await db
    .select({ status: reservations.status })
    .from(reservations)
    .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)))
    .limit(1);
  if (!reservation) return { error: LINK_INVALID };
  if (reservation.status !== "ongoing") return { error: "Diese Miete ist bereits abgeschlossen." };
  if (await isSelfServiceReservation(db, storeId, reservationId)) return { error: LINK_INVALID };

  const form = await loadReturnForm(db, storeId, reservationId);
  if ("refused" in form) return { error: "Die Rückgabe kann hier nicht erfasst werden. Bitte wenden Sie sich an den Vermieter." };
  const valid = validateCustomerReturnInput(form, input);
  if ("error" in valid) return valid;

  if (valid.odometerKm !== null) {
    const productRows = await db
      .select({ productId: reservationItems.productId })
      .from(reservationItems)
      .where(eq(reservationItems.reservationId, reservationId));
    const previous = await validateOdometerAgainstPreviousReturn({
      storeId,
      productIds: [...new Set(productRows.flatMap(({ productId }) => (productId ? [productId] : [])))],
      odometerKm: valid.odometerKm,
      excludeReservationId: reservationId,
    });
    if (!previous.valid) {
      return {
        error: `Der Kilometerstand darf nicht niedriger als der zuletzt erfasste Rückgabestand von ${previous.previousReturnOdometerKm?.toLocaleString("de-CH")} km sein.`,
      };
    }
  }

  // Erst die Fotos in den Speicher (keine Ein-/Ausgabe in der Transaktion, die bis zu dreimal
  // laufen kann); scheitert der Abschluss, werden sie wieder entfernt.
  const uploaded: string[] = [];
  const stored: Array<Array<{ key: string; url: string; caption: string }>> = [];
  try {
    for (const section of valid.sections) {
      const photos = [];
      for (const photo of section.photos) {
        const file = await storePhoto(storeId, photo);
        uploaded.push(file.key);
        photos.push(file);
      }
      stored.push(photos);
    }
  } catch (error) {
    log.error("reservation", `customer return photo upload failed: ${error instanceof Error ? error.name : "unknown"}`);
    await removeFiles(storeId, uploaded);
    return { error: "Die Rückgabefotos konnten nicht gespeichert werden. Bitte versuchen Sie es erneut." };
  }

  const returnedAt = new Date();
  const hasDamage = valid.damageDescription !== null;
  const notes = [
    CUSTOMER_RETURN_LINK_LABEL,
    `Rückgabeort: ${valid.returnAddress}`,
    ...valid.sections.flatMap((section) =>
      section.operatingHours !== null
        ? [`Betriebsstundenstand ${section.title}: ${section.operatingHours.toLocaleString("de-CH")} h`]
        : [],
    ),
  ].join("\n");

  let outcome: { inspectionId: string; replacedKeys: string[]; charges: Awaited<ReturnType<typeof planReturnCharges>> };
  try {
    outcome = await runReservationOnlyChange({ reservationId, storeId }, async (tx, lock) => {
      const [claimed] = await tx
        .select({ id: reservationReturnLinks.id })
        .from(reservationReturnLinks)
        .where(and(usableReturnLinkCondition(link.id), eq(reservationReturnLinks.storeId, storeId)))
        .for("update");
      if (!claimed) throw new ReturnRefused(LINK_INVALID);
      const [locked] = await tx
        .select({ status: reservations.status })
        .from(reservations)
        .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)))
        .for("update");
      if (locked?.status !== "ongoing") throw new ReturnRefused("Diese Miete ist bereits abgeschlossen.");

      // Ein liegengebliebener Entwurf des Personals wird ersetzt (wie createInspection);
      // ein fertiges Rueckgabeprotokoll sperrt.
      const [existing] = await tx
        .select({ id: inspections.id, status: inspections.status })
        .from(inspections)
        .where(and(eq(inspections.reservationId, reservationId), eq(inspections.storeId, storeId), eq(inspections.type, "return")))
        .limit(1)
        .for("update");
      if (existing && existing.status !== "draft") throw new ReturnRefused("Die Rückgabe wurde bereits erfasst.");
      let replacedKeys: string[] = [];
      if (existing) {
        const oldItems = await tx
          .select({ id: inspectionItems.id })
          .from(inspectionItems)
          .where(eq(inspectionItems.inspectionId, existing.id));
        if (oldItems.length) {
          const ids = oldItems.map(({ id }) => id);
          const oldPhotos = await tx
            .select({ photoKey: inspectionPhotos.photoKey, thumbnailKey: inspectionPhotos.thumbnailKey })
            .from(inspectionPhotos)
            .where(inArray(inspectionPhotos.inspectionItemId, ids));
          replacedKeys = oldPhotos.flatMap(({ photoKey, thumbnailKey }) =>
            [photoKey, thumbnailKey].filter((value): value is string => Boolean(value)),
          );
          await tx.delete(inspectionPhotos).where(inArray(inspectionPhotos.inspectionItemId, ids));
          await tx.delete(inspectionItems).where(eq(inspectionItems.inspectionId, existing.id));
        }
      }

      const charges = await planReturnCharges(tx, {
        reservationId,
        storeId,
        now: returnedAt,
        returnOdometerKm: valid.odometerKm,
      });
      if (charges === "invalid") throw new ReturnRefused("Die Rückgabe konnte nicht gespeichert werden.");

      const inspectionId = existing?.id ?? nanoid();
      const inspectionRow = {
        status: "signed" as const,
        notes,
        performedById: null,
        performedAt: returnedAt,
        hasDamage,
        damageDescription: valid.damageDescription,
        estimatedDamageCost: null,
        odometerKm: valid.odometerKm,
        excessKm: charges.mileage?.excessKm ?? null,
        mileageChargeAmount: charges.mileage ? charges.mileage.chargeAmount.toFixed(2) : null,
        customerSignature: input.signature,
        signedAt: returnedAt,
        updatedAt: returnedAt,
      };
      if (existing) {
        await tx.update(inspections).set({ ...inspectionRow, templateId: null }).where(eq(inspections.id, inspectionId));
      } else {
        await tx.insert(inspections).values({
          id: inspectionId,
          storeId,
          reservationId,
          type: "return",
          ...inspectionRow,
          createdAt: returnedAt,
        });
      }
      for (const [index, section] of valid.sections.entries()) {
        const itemId = nanoid();
        await tx.insert(inspectionItems).values({
          id: itemId,
          inspectionId,
          reservationItemId: section.reservationItemId,
          productUnitId: section.productUnitId,
          productSnapshot: { name: section.title },
          operatingHours: section.operatingHours === null ? null : section.operatingHours.toFixed(2),
          overallCondition: hasDamage ? "damaged" : "good",
          notes: hasDamage ? valid.damageDescription : null,
          createdAt: returnedAt,
        });
        const photos = stored[index] ?? [];
        if (photos.length) {
          await tx.insert(inspectionPhotos).values(
            photos.map((photo, displayOrder) => ({
              id: nanoid(),
              inspectionItemId: itemId,
              photoKey: photo.key,
              photoUrl: photo.url,
              caption: photo.caption,
              displayOrder,
              createdAt: returnedAt,
            })),
          );
        }
      }

      await writeReturnCharges(tx, {
        reservationId,
        storeId,
        userId: null,
        now: returnedAt,
        plan: charges,
        source: CUSTOMER_RETURN_LINK_SOURCE,
      });
      const marker = { source: CUSTOMER_RETURN_LINK_SOURCE, returnLinkId: link.id, inspectionId };
      const lateReturn = lateReturnActivityMetadata(charges);
      await tx.insert(reservationActivity).values({
        reservationId,
        activityType: "inspection_return_completed",
        userId: null,
        description: CUSTOMER_RETURN_LINK_LABEL,
        metadata: {
          ...marker,
          odometerKm: valid.odometerKm,
          returnAddress: valid.returnAddress,
          ...(lateReturn ? { lateReturn } : {}),
        },
      });
      await tx.insert(reservationActivity).values({
        reservationId,
        activityType: "inspection_signed",
        userId: null,
        description: `${CUSTOMER_RETURN_LINK_LABEL} – vom Kunden unterschrieben`,
        metadata: marker,
      });
      if (hasDamage) {
        await tx.insert(reservationActivity).values({
          reservationId,
          activityType: "inspection_damage_detected",
          userId: null,
          description: valid.damageDescription,
          metadata: { ...marker, description: valid.damageDescription, estimatedCost: null },
        });
      }

      const change = await changeReservationStatus(tx, {
        lock,
        reservationId,
        storeId,
        to: "completed",
        actor: "customer",
        actorUserId: null,
        expectedFrom: "ongoing",
        now: returnedAt,
        activity: { description: CUSTOMER_RETURN_LINK_LABEL, metadata: marker },
      });
      if (!change.changed) throw new ReturnRefused("Diese Miete ist bereits abgeschlossen.");

      // Rueckgabeort wie bei der Selbstmiete am Auftrag (Anzeige «Rückgabeort» in der Buchung).
      await tx
        .update(reservations)
        .set({
          returnLocationId: null,
          returnLocationSnapshot: {
            type: "additional",
            name: "Rückgabeort",
            address: valid.returnAddress,
            city: null,
            postalCode: null,
            country: "CH",
            latitude: valid.returnLatitude,
            longitude: valid.returnLongitude,
          },
        })
        .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)));
      await tx
        .update(reservationReturnLinks)
        .set({ usedAt: returnedAt, inspectionId, updatedAt: returnedAt })
        .where(eq(reservationReturnLinks.id, link.id));
      return { inspectionId, replacedKeys, charges };
    });
  } catch (error) {
    await removeFiles(storeId, uploaded);
    if (error instanceof ReturnRefused) return { error: error.message };
    if (isReservationChangeBusyError(error)) return { error: "Bitte versuchen Sie es in einem Moment erneut." };
    throw error;
  }

  const { inspectionId, replacedKeys, charges } = outcome;
  if (charges === "invalid") return { error: "Die Rückgabe konnte nicht gespeichert werden." };
  await removeFiles(storeId, replacedKeys.filter((key) => !uploaded.includes(key)));

  // Nach dem Commit; jeder Schritt fuer sich, keiner macht die Rueckgabe rueckgaengig.
  await issueReturnChargeInvoice(charges);
  await notifyAfterCustomerReturn({
    storeId,
    reservationId,
    inspectionId,
    returnedAt,
    valid,
    charges,
  }).catch((error) => {
    log.error("reservation", `customer return notifications failed: ${error instanceof Error ? error.message : String(error)}`);
  });

  return {
    success: true,
    excessKm: charges.mileage?.excessKm ?? 0,
    mileageAmount: charges.mileage?.chargeAmount ?? 0,
    lateDays: charges.late?.lateDays ?? 0,
    lateAmount: charges.late?.amount ?? 0,
  };
}

async function notifyAfterCustomerReturn(input: {
  storeId: string;
  reservationId: string;
  inspectionId: string;
  returnedAt: Date;
  valid: Validated;
  charges: Exclude<Awaited<ReturnType<typeof planReturnCharges>>, "invalid">;
}) {
  const [row] = await db
    .select({
      number: reservations.number,
      startDate: reservations.startDate,
      endDate: reservations.endDate,
      totalAmount: reservations.totalAmount,
      currency: reservations.currency,
      customerId: customers.id,
      firstName: customers.firstName,
      lastName: customers.lastName,
      email: customers.email,
      phone: customers.phone,
      store: {
        id: stores.id,
        name: stores.name,
        email: stores.email,
        discordWebhookUrl: stores.discordWebhookUrl,
        ownerPhone: stores.ownerPhone,
        notificationSettings: stores.notificationSettings,
        settings: stores.settings,
      },
    })
    .from(reservations)
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(stores, eq(stores.id, reservations.storeId))
    .where(and(eq(reservations.id, input.reservationId), eq(reservations.storeId, input.storeId)))
    .limit(1);
  if (!row) return;
  const { valid, charges } = input;

  const protocol = await getInspectionReportPdfBuffer(input.inspectionId, "de");
  await sendCustomerReturnEmails({
    storeId: input.storeId,
    reservationId: input.reservationId,
    customerId: row.customerId,
    customerEmail: row.email,
    storeEmail: row.store.email,
    protocol,
    summary: {
      reservationNumber: row.number,
      storeName: row.store.name,
      firstName: row.firstName,
      customerName: `${row.firstName} ${row.lastName}`.trim(),
      returnedAt: formatStoreDateTime(input.returnedAt, row.store.settings),
      returnAddress: valid.returnAddress,
      odometerKm: valid.odometerKm,
      operatingHours: valid.sections.flatMap((section) =>
        section.operatingHours !== null ? [{ title: section.title, hours: section.operatingHours }] : [],
      ),
      damageDescription: valid.damageDescription,
      excessKm: charges.mileage?.excessKm ?? 0,
      mileageAmount: charges.mileage?.chargeAmount ?? 0,
      lateDays: charges.late?.lateDays ?? 0,
      lateAmount: charges.late?.amount ?? 0,
      currency: charges.mileage?.currency ?? charges.lateCurrency,
    },
  });

  // Push, SMS oder Discord nach Elvis' Einstellungen fuer «Miete abgeschlossen».
  await dispatchNotification("reservation_completed", {
    actor: "customer",
    store: row.store,
    reservation: {
      id: input.reservationId,
      number: row.number,
      startDate: row.startDate,
      endDate: row.endDate,
      totalAmount: Number(row.totalAmount),
      currency: row.currency,
    },
    customer: { firstName: row.firstName, lastName: row.lastName, email: row.email, phone: row.phone },
  });
}
