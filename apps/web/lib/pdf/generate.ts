import { validateReservationContract } from "@louez/api/services";
import {
  getCustomerFieldValues,
  listCustomerFieldDefinitions,
} from "@louez/api/services/customer-fields";
import { listReservationItemDetails } from "@louez/api/services/customer-fields-online";
import { renderToBuffer } from "@react-pdf/renderer";
import { ContractDocument, SupportedLocale } from "./contract";
import { db } from "@louez/db";
import { customerRentalSelfService, documents, reservationContractSignatures, reservations, stores } from "@louez/db";
import { eq, and, sql, desc } from "drizzle-orm";
import { nanoid } from "nanoid";
import { readStoreLogoForPdf } from "./image-utils";
import { getContractCustomerFieldLines } from "./util.contract-customer-fields";
import { getContractItemDetailLines } from "./util.contract-item-details";
import { getReservationInsuredProductIds } from "@/lib/reservations/get-insured-product-ids";
import { reservationCurrency } from "@/lib/reservations/payment-billing-facts";
import { getCustomerPaymentRows } from "@/lib/reservations/util.payment-status";
import { isReservationItemInsured, resolveReservationBilling } from "@louez/utils";

import { getContractTestWatermark, getContractTranslations } from "./contract-i18n";
import { formatStoreDate } from "@/lib/utils/store-date";
import { readArchivedContract } from "./stored-contract";
import { storedPdfBuffer } from "./util.stored-pdf";
import { decryptCustomerDocument } from "@/lib/customer-intake/security";
import { renderablePngDataUrl } from "./png-check";

interface GenerateContractOptions {
  reservationId: string;
  regenerate?: boolean;
  /**
   * Elvis (selbstmiete, elvis.13): Rueckgabe-Kopie des Vertrags mit Rueckgabeprotokoll (km,
   * Betriebsstunden, Schaden, Fotos, Unterschrift). Wird nicht gespeichert, sondern als Dokument
   * zurueckgegeben (Dateiname `…_Rueckgabe.pdf`); null ohne Vertrag oder ohne Rueckgabe-Unterschrift.
   */
  returnCopy?: boolean;
  locale?: SupportedLocale;
}

function toNonEmptyString(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  return value.trim().length > 0 ? value : null;
}

/** Elvis (vertrag-pdf, elvis.13): Dateiname «TT-MM-JJ_<Nr>_<Nachname>.pdf». */
function getContractFileName(startDate: Date, reservationNumber: string, lastName: string, timezone?: string) {
  const date = new Intl.DateTimeFormat("de-CH", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    timeZone: timezone ?? "Europe/Zurich",
  }).format(startDate).replaceAll(".", "-");
  const safeNumber = reservationNumber.replace(/[^A-Za-z0-9_-]/g, "_");
  const safeLastName = lastName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_-]/g, "_");
  return `${date}_${safeNumber}_${safeLastName}.pdf`;
}

export async function generateContract({
  reservationId,
  regenerate = false,
  returnCopy = false,
}: GenerateContractOptions) {
  // The stored contract is dated from this read, not from the end of the render: a signature
  // recorded while it renders is newer, so the next download renders it again.
  const readAt = new Date();

  // Get reservation with all relations including payments and assigned units
  const reservation = await db.query.reservations.findFirst({
    where: eq(reservations.id, reservationId),
    with: {
      items: {
        with: {
          assignedUnits: true,
        },
      },
      customer: true,
      payments: true,
    },
  });

  if (!reservation) {
    throw new Error("Reservation not found");
  }

  // An archived reservation's stored contract is its record: returned as stored,
  // never validated or rendered again, whoever asks for it.
  if (reservation.archivedAt) {
    const archived = await readArchivedContract(reservationId);
    if (archived) return archived.document;
  }

  // Elvis (elvis.18): Vertraege IMMER deutsch -- die Option `locale` der Aufrufer (?lang,
  // reservation.locale, Accept-Language des abrufenden Browsers) wird bewusst nicht beachtet,
  // sonst wechselt die Sprache des gespeicherten Vertrags mit dem letzten Abruf.
  const locale: SupportedLocale = "de";

  const automaticallyValidatedAt = !reservation.contractValidatedAt
    ? await db.transaction((tx) =>
        validateReservationContract(
          tx,
          reservation.id,
          reservation.storeId,
          reservation.payments.some(
            (payment) =>
              payment.type === "rental" &&
              payment.status === "completed" &&
              Number(payment.amount) > 0,
          )
            ? "payment"
            : "confirmation",
        ),
      )
    : null;
  if (automaticallyValidatedAt) {
    reservation.contractValidatedAt = automaticallyValidatedAt;
  } else if (!reservation.contractValidatedAt) {
    // Another request may have validated it in the meantime.
    const current = await db.query.reservations.findFirst({
      where: and(
        eq(reservations.id, reservation.id),
        eq(reservations.storeId, reservation.storeId),
      ),
      columns: { contractValidatedAt: true },
    });
    if (current) {
      reservation.contractValidatedAt = current.contractValidatedAt;
    }
  }

  const drawnSignature =
    reservation.signatureMethod === "in_store"
      ? ((await db.query.reservationContractSignatures.findFirst({
          where: eq(reservationContractSignatures.reservationId, reservation.id),
          columns: { signerName: true, image: true },
        })) ?? null)
      : null;
  // Elvis (selbstmiete, elvis.13): die bei der Abholung auf dem Geraet des Kunden gezeichnete
  // Unterschrift steht im Kundenkasten wie eine im Laden gezeichnete (v3-Unterschriftenmodell).

  // Get store
  const store = await db.query.stores.findFirst({
    where: eq(stores.id, reservation.storeId),
  });

  if (!store) {
    throw new Error("Store not found");
  }

  // Elvis (selbstmiete, elvis.13): Protokoll der Selbstmiete (Abholung/Rueckgabe) fuer Vertrag und Rueckgabe-Kopie.
  const selfService = await db.query.customerRentalSelfService.findFirst({
    where: eq(customerRentalSelfService.reservationId, reservationId),
  });
  const readEvidence = (encrypted: string | null, iv: string | null) => {
    if (!encrypted || !iv) return [] as { caption: string; dataUrl: string }[];
    try {
      const parsed = JSON.parse(decryptCustomerDocument(encrypted, iv).toString("utf8")) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item): item is { caption: string; dataUrl: string } =>
        item !== null && typeof item === "object" && typeof item.caption === "string" &&
        typeof item.dataUrl === "string" && /^data:image\/(?:jpeg|png|webp);base64,/i.test(item.dataUrl),
      );
    } catch {
      return [];
    }
  };

  // Check if contract already exists
  const existingContract = await db.query.documents.findFirst({
    where: and(eq(documents.reservationId, reservationId), eq(documents.type, "contract")),
  });
  if (returnCopy && (!existingContract || !selfService?.returnSignature)) return null;

  // Elvis (vor Livegang): ein in v2 versiegelter Vertrag bleibt die gespeicherte Datei, wie in
  // elvis.13 (isStoredSigned). Ohne das wuerde die Rueckfuellung der v2-Unterschriften (0160)
  // gespeicherte Vertraege, deren Datei vor dem Unterschriftszeitpunkt liegt, neu erzeugen.
  if (!returnCopy && existingContract?.contractSealedAt) {
    return existingContract;
  }

  if (
    !returnCopy &&
    existingContract &&
    !regenerate &&
    !automaticallyValidatedAt &&
    (!reservation.signedAt || existingContract.generatedAt >= reservation.signedAt)
  ) {
    return existingContract;
  }

  // Generate document number
  const documentNumber = await generateDocumentNumber(store.id);

  // Use reservation creation date as document date (for consistency across regenerations)
  const documentData = {
    number: documentNumber,
    generatedAt: reservation.createdAt,
  };

  // Get translations for the locale
  const translations = getContractTranslations(locale);

  const pdfLogoUrl = await readStoreLogoForPdf(store);

  const shouldIncludeFullCgv = store.includeCgvInContract;
  const isFinalContract = Boolean(reservation.signedAt || reservation.contractValidatedAt);
  const storeCgvRaw = store.cgv ?? "";
  const storeCgv = toNonEmptyString(storeCgvRaw);
  const hasExistingCgvSnapshot =
    existingContract?.cgvSnapshot !== null && existingContract?.cgvSnapshot !== undefined;
  const existingCgvSnapshotRaw = hasExistingCgvSnapshot
    ? (existingContract?.cgvSnapshot ?? "")
    : "";

  let fullCgvHtml: string | null = null;
  let cgvSnapshotToPersist: string | undefined = undefined;

  // Validated or signed contracts keep their snapshot whatever the current store setting.
  if (isFinalContract && (shouldIncludeFullCgv || hasExistingCgvSnapshot)) {
    const resolvedSnapshotRaw = hasExistingCgvSnapshot ? existingCgvSnapshotRaw : storeCgvRaw;
    fullCgvHtml = toNonEmptyString(resolvedSnapshotRaw);

    // Older final contracts get their snapshot on their first regeneration.
    if (!hasExistingCgvSnapshot) {
      cgvSnapshotToPersist = resolvedSnapshotRaw;
    }
  } else if (shouldIncludeFullCgv) {
    fullCgvHtml = storeCgv;
  }

  // Elvis (selbstmiete, elvis.13): Haftung und Einsatz als Teil des Anhangs.
  if (selfService) {
    fullCgvHtml = `${fullCgvHtml ?? ""}<h2>Haftung</h2><p>Der Mieter ist verpflichtet, das Fahrzeug bei der Übernahme auf Schäden sowie technische und mechanische Mängel zu kontrollieren. Der Mieter haftet für alle von ihm verursachten Schäden am Fahrzeug und Zubehör. Reparaturen werden durch den Vermieter bei einer Werkstatt in Auftrag gegeben und dem Mieter in Rechnung gestellt. Beim Aufleuchten einer Warnlampe ergreift der Mieter keine eigene Initiative, sondern ruft den Vermieter an. Der Vermieter ist Eigentümer des Mietwagens und darf das Fahrzeug bei ausstehenden Zahlungen zurückholen.</p><ul><li>Die Selbsthaftung beträgt CHF 2'000.</li><li>Rauchen ist in den Fahrzeugen verboten.</li><li>Bei eingehenden Bussen werden der Polizei die Personalien des Mieters ausgehändigt.</li><li>Einige Fahrzeuge sind mit GPS-Trackern ausgestattet.</li></ul><h2>Einsatz des Mietfahrzeugs</h2><p>Der Einsatz des Mietfahrzeugs darf dem öffentlichen Ruf des Vermieters nicht schaden und darf dem Zweck des Vermieters nicht entgegenwirken. Bei starker Verschmutzung ist das Mietfahrzeug zu reinigen. Angefangene Stunden werden berechnet.</p>`;
  }

  const insuredProductIds = await getReservationInsuredProductIds(reservation);

  // Read at generation time: the stored PDF keeps these values even if the
  // customer record, the rented units' details or the field definitions
  // change afterwards.
  const [customerFieldDefinitions, customerFieldValues, itemDetails] = await Promise.all([
    listCustomerFieldDefinitions(reservation.storeId, { activeOnly: true, scope: "customer" }),
    getCustomerFieldValues(reservation.storeId, reservation.customer.id),
    listReservationItemDetails({
      storeId: reservation.storeId,
      reservationId: reservation.id,
      audience: "team",
    }),
  ]);
  // A calendar day has no timezone: noon UTC never slips to the day before.
  const formatFieldDate = (isoDate: string) =>
    formatStoreDate(new Date(`${isoDate}T12:00:00Z`), "UTC", "MEDIUM_DATE", locale);
  // Stored as "80.5": the contract reads "80,5" in French.
  const numberFormat = new Intl.NumberFormat(locale);
  const formatFieldNumber = (value: number) => numberFormat.format(value);
  const customFieldLines = getContractCustomerFieldLines(
    customerFieldDefinitions,
    customerFieldValues,
    {
      customerType: reservation.customer.customerType,
      formatDate: formatFieldDate,
      formatNumber: formatFieldNumber,
    },
  );
  const itemDetailLines = getContractItemDetailLines(itemDetails, {
    formatDate: formatFieldDate,
    formatNumber: formatFieldNumber,
  });

  // Generate PDF buffer
  const pdfBuffer = await renderToBuffer(
    ContractDocument({
      reservation: {
        number: reservation.number,
        startDate: reservation.startDate,
        endDate: reservation.endDate,
        subtotalAmount: reservation.subtotalAmount,
        depositAmount: reservation.depositAmount,
        totalAmount: reservation.totalAmount,
        deliveryFee: reservation.deliveryFee,
        discountAmount: reservation.discountAmount,
        dailyMileageAllowanceKm: reservation.dailyMileageAllowanceKm,
        mileageRatePerKm: reservation.mileageRatePerKm,
        subtotalExclTax: reservation.subtotalExclTax,
        taxAmount: reservation.taxAmount,
        taxRate: reservation.taxRate,
        taxDisplayMode: reservation.taxDisplayMode,
        signedAt: reservation.signedAt,
        contractValidatedAt: reservation.contractValidatedAt,
        signatureMethod: reservation.signatureMethod,
        signatureIp: reservation.signatureIp,
        // Elvis (G8a): nur vollstaendige PNGs rendern -- ein kaputtes liess react-pdf minutenlang rechnen.
        drawnSignature:
          (drawnSignature && renderablePngDataUrl(drawnSignature.image) ? drawnSignature : null) ??
          (renderablePngDataUrl(selfService?.pickupSignature)
            ? {
                signerName: [reservation.customer.firstName, reservation.customer.lastName].filter(Boolean).join(" "),
                image: selfService!.pickupSignature!,
              }
            : null),
        createdAt: reservation.createdAt,
        customer: {
          ...reservation.customer,
          ...resolveReservationBilling(reservation, reservation.customer),
          customFieldLines,
        },
        outboundMethod: reservation.outboundMethod,
        returnMethod: reservation.returnMethod,
        deliveryAddress: reservation.deliveryAddress,
        deliveryCity: reservation.deliveryCity,
        deliveryPostalCode: reservation.deliveryPostalCode,
        returnAddress: reservation.returnAddress,
        returnCity: reservation.returnCity,
        returnPostalCode: reservation.returnPostalCode,
        pickupLocationSnapshot: reservation.pickupLocationSnapshot,
        returnLocationSnapshot: reservation.returnLocationSnapshot,
        items: reservation.items.map((item) => ({
          productSnapshot: item.productSnapshot as { name: string; description?: string | null },
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          assignedUnitIdentifiers:
            item.assignedUnits?.map((au) => au.identifierSnapshot).filter(Boolean) || [],
          insured: isReservationItemInsured(item, insuredProductIds),
          detailLines: itemDetailLines.get(item.id) ?? [],
        })),
        // Of the deposit holds, the contract states the one on the customer's card, held
        // or captured: an attempt, a refusal, a second authorization and a released
        // hold are no payment of the contract.
        payments: getCustomerPaymentRows(reservation.payments, reservation.depositPaymentIntentId)
          .filter((payment) => !(payment.type === "deposit_hold" && payment.status === "cancelled"))
          .map((payment) => ({
            id: payment.id,
            amount: payment.amount,
            type: payment.type as "rental" | "deposit" | "deposit_return" | "damage",
            method: payment.method as "stripe" | "cash" | "card" | "transfer" | "check" | "other" | "twint",
            status: payment.status as "pending" | "completed" | "failed" | "refunded",
            paidAt: payment.paidAt,
            createdAt: payment.createdAt,
          })),
      },
      store: {
        name: store.name,
        slug: store.slug,
        logoUrl: pdfLogoUrl,
        address: store.address,
        phone: store.phone,
        email: store.email,
        siret: null, // SIRET can be added to store settings in future
        tvaNumber: store.settings?.tax?.taxNumber || null,
        primaryColor: store.theme?.primaryColor || "#0066FF",
        billingAddress: store.settings?.billingAddress || null,
      },
      document: documentData,
      locale,
      translations,
      currency: reservationCurrency(reservation.currency, store.settings),
      timezone: store.settings?.timezone || undefined,
      fullCgvHtml,
      // A test reservation's contract binds no one (packages/db test-reservations.ts).
      watermark: reservation.isTest ? getContractTestWatermark(locale) : null,
      // Elvis (selbstmiete, vertrag-pdf, elvis.13): Protokoll der Selbstmiete, Rueckgabe-Kopie,
      // elektronisch unterzeichneter Vermieterkasten.
      termsAcceptedAt: selfService?.termsAcceptedAt,
      isReturnCopy: returnCopy,
      selfServiceProtocol: selfService ? {
        pickupOperatingHours: selfService.pickupOperatingHours,
        returnOperatingHours: returnCopy ? selfService.returnOperatingHours : null,
        pickupOdometerKm: selfService.pickupOdometerKm,
        returnOdometerKm: returnCopy ? selfService.returnOdometerKm : null,
        returnSignatureImage: returnCopy ? renderablePngDataUrl(selfService.returnSignature) : null,
        damageDescription: selfService.damageDescription,
        returnDamageDescription: returnCopy ? selfService.returnDamageDescription : null,
        pickupPhotos: readEvidence(selfService.pickupEvidenceEncrypted, selfService.pickupEvidenceIv),
        returnPhotos: returnCopy ? readEvidence(selfService.returnEvidenceEncrypted, selfService.returnEvidenceIv) : [],
      } : null,
      electronicOwnerStatement: selfService
        ? "Dieses Dokument ist elektronisch unterzeichnet und daher ohne Unterschrift gültig."
        : null,
      electronicOwnerSignedAt: selfService?.createdAt ?? null,
    }),
  );

  // For now, store in database as base64 (in production, upload to R2/S3)
  const base64Content = pdfBuffer.toString("base64");
  const fileName = getContractFileName(
    reservation.startDate,
    reservation.number,
    reservation.customer.lastName,
    store.settings?.timezone,
  );

  // Elvis (selbstmiete, elvis.13): die Rueckgabe-Kopie wird nicht gespeichert.
  if (returnCopy && existingContract) {
    return {
      ...existingContract,
      fileUrl: `data:application/pdf;base64,${base64Content}`,
      fileName: fileName.replace(/\.pdf$/i, "_Rueckgabe.pdf"),
    };
  }

  // A reservation has one contract: a stale or regenerated one is updated in place.
  if (existingContract) {
    const updateData: {
      fileUrl: string;
      fileName: string;
      generatedAt: Date;
      cgvSnapshot?: string | null;
    } = {
      fileUrl: `data:application/pdf;base64,${base64Content}`,
      fileName,
      generatedAt: readAt,
    };

    if (cgvSnapshotToPersist !== undefined) {
      updateData.cgvSnapshot = cgvSnapshotToPersist;
    }

    await db.update(documents).set(updateData).where(eq(documents.id, existingContract.id));

    return await db.query.documents.findFirst({
      where: eq(documents.id, existingContract.id),
    });
  }

  // Create new document record
  const documentId = nanoid();
  await db.insert(documents).values({
    id: documentId,
    reservationId: reservation.id,
    type: "contract",
    number: documentNumber,
    fileName,
    fileUrl: `data:application/pdf;base64,${base64Content}`,
    cgvSnapshot: isFinalContract && shouldIncludeFullCgv ? storeCgvRaw : null,
    generatedAt: readAt,
  });

  return await db.query.documents.findFirst({
    where: eq(documents.id, documentId),
  });
}

async function generateDocumentNumber(storeId: string): Promise<string> {
  const year = new Date().getFullYear();

  // Get all documents for reservations belonging to this store
  const storeReservations = await db.query.reservations.findMany({
    where: eq(reservations.storeId, storeId),
    columns: { id: true },
  });

  const reservationIds = storeReservations.map((r) => r.id);

  if (reservationIds.length === 0) {
    return `${year}-0001`;
  }

  // Get last document for these reservations this year
  const lastDoc = await db.query.documents.findFirst({
    where: and(
      sql`${documents.reservationId} IN (${sql.join(
        reservationIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
      sql`YEAR(${documents.createdAt}) = ${year}`,
    ),
    orderBy: [desc(documents.createdAt)],
  });

  let sequence = 1;
  if (lastDoc && lastDoc.number) {
    const parts = lastDoc.number.split("-");
    if (parts.length === 2) {
      sequence = parseInt(parts[1], 10) + 1;
    }
  }

  return `${year}-${sequence.toString().padStart(4, "0")}`;
}

export async function getContractPdfBuffer(reservationId: string): Promise<Buffer | null> {
  const contract = await db.query.documents.findFirst({
    where: and(eq(documents.reservationId, reservationId), eq(documents.type, "contract")),
  });

  return contract ? storedPdfBuffer(contract) : null;
}
