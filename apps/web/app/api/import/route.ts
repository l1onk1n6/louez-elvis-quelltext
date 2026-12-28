import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { and, eq } from "drizzle-orm";

import { db, customers, nextProductSlug, products } from "@louez/db";
import { pricingModeToMinutes } from "@louez/utils";
import { getCurrentStore, currentUserHasPermission } from "@/lib/store-context";
import { parseCsv, publicCsvImportError } from "@/lib/export/parse-csv";

const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
  const store = await getCurrentStore();
  if (!store) return new NextResponse("Unauthorized", { status: 401 });
  if (!(await currentUserHasPermission("manage_settings"))) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const form = await request.formData();
  const type = form.get("type");
  const file = form.get("file");
  if ((type !== "customers" && type !== "products") || !(file instanceof File)) {
    return NextResponse.json({ error: "Choose a customer or product CSV file." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "The CSV file exceeds the 10 MB limit." }, { status: 413 });
  }

  try {
    const table = parseCsv(await file.text());
    const [headers, ...rows] = table;
    if (rows.length > 5000) {
      return NextResponse.json({ error: "A CSV import may contain at most 5,000 rows." }, { status: 413 });
    }
    const index = new Map(headers.map((header, i) => [header.trim().toLowerCase(), i]));
    const value = (row: string[], ...names: string[]) => {
      for (const name of names) {
        const i = index.get(name.toLowerCase());
        if (i !== undefined) return row[i]?.trim() ?? "";
      }
      return "";
    };

    if (type === "customers") {
      if (!index.has("email") || !index.has("first name") || !index.has("last name")) {
        return NextResponse.json({ error: "Customer CSV needs Email, First Name and Last Name columns." }, { status: 400 });
      }
      const ownedProducts = await db.query.products.findMany({
        where: eq(products.storeId, store.id),
        columns: { id: true, name: true },
      });
      const allowedProductIds = new Set(ownedProducts.map((product) => product.id));
      const productIdByName = new Map(ownedProducts.map((product) => [product.name.trim().toLowerCase(), product.id]));
      let created = 0;
      let updated = 0;
      const errors: Array<{ row: number; message: string }> = [];

      await db.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const email = value(row, "email").toLowerCase();
          const firstName = value(row, "first name");
          const lastName = value(row, "last name");
          if (!email.includes("@") || !firstName || !lastName) {
            errors.push({ row: i + 2, message: "Email, First Name or Last Name is invalid." });
            continue;
          }
          let overrides: Record<string, string> = {};
          const rawOverrides = value(row, "product price overrides");
          if (rawOverrides) {
            try {
              const parsed = JSON.parse(rawOverrides);
              if (Array.isArray(parsed)) {
                for (const entry of parsed) {
                  if (!entry || typeof entry !== "object") continue;
                  const item = entry as { productId?: unknown; productName?: unknown; price?: unknown };
                  const productId =
                    typeof item.productId === "string" && allowedProductIds.has(item.productId)
                      ? item.productId
                      : typeof item.productName === "string"
                        ? productIdByName.get(item.productName.trim().toLowerCase())
                        : undefined;
                  const amount = Number(item.price);
                  if (productId && Number.isFinite(amount) && amount >= 0) {
                    overrides[productId] = amount.toFixed(2);
                  }
                }
              } else if (parsed && typeof parsed === "object") {
                for (const [productId, raw] of Object.entries(parsed)) {
                  const amount = Number(raw);
                  if (allowedProductIds.has(productId) && Number.isFinite(amount) && amount >= 0) {
                    overrides[productId] = amount.toFixed(2);
                  }
                }
              } else {
                throw new Error("invalid price overrides");
              }
            } catch {
              errors.push({ row: i + 2, message: "Product Price Overrides must be valid JSON." });
              continue;
            }
          }
          const group = value(row, "customer group") || null;
          const rawDiscount = value(row, "group discount percent");
          const parsedDiscount = rawDiscount ? Number(rawDiscount) : null;
          if (parsedDiscount !== null && (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > 100)) {
            errors.push({ row: i + 2, message: "Group Discount Percent must be between 0 and 100." });
            continue;
          }
          const existingGroupMember = group
            ? await tx.query.customers.findFirst({
                where: and(eq(customers.storeId, store.id), eq(customers.customerGroup, group)),
                columns: { groupDiscountPercent: true },
              })
            : null;
          const discount =
            parsedDiscount ??
            (existingGroupMember?.groupDiscountPercent == null
              ? null
              : Number(existingGroupMember.groupDiscountPercent));
          // v3: its own customer export heads the column "Type" (elvis.13: "Customer Type").
          const customerType: "business" | "individual" = value(row, "customer type", "type").toLowerCase() === "business" ? "business" : "individual";
          const companyName = value(row, "company") || null;
          if (customerType === "business" && !companyName) {
            errors.push({ row: i + 2, message: "Business customers need a Company value." });
            continue;
          }
          const values = {
            customerType, email, firstName, lastName,
            companyName,
            companyNumber: value(row, "company number") || null,
            vatNumber: value(row, "vat number") || null,
            phone: value(row, "phone") || null,
            address: value(row, "address") || null,
            postalCode: value(row, "postal code") || null,
            city: value(row, "city") || null,
            country: value(row, "country").toUpperCase() || null,
            customerGroup: group,
            groupDiscountPercent: group && discount !== null ? discount.toFixed(2) : null,
            productPriceOverrides: overrides,
            notes: value(row, "notes") || null,
            updatedAt: new Date(),
          };
          const existing = await tx.query.customers.findFirst({
            where: and(eq(customers.storeId, store.id), eq(customers.email, email)),
          });
          if (existing) {
            await tx.update(customers).set(values).where(eq(customers.id, existing.id));
            updated++;
          } else {
            await tx.insert(customers).values({ id: nanoid(), storeId: store.id, ...values, createdVia: "import" });
            created++;
          }
          if (group && discount !== null) {
            await tx.update(customers)
              .set({ groupDiscountPercent: discount.toFixed(2) })
              .where(and(eq(customers.storeId, store.id), eq(customers.customerGroup, group)));
          }
        }
      });
      return NextResponse.json({ created, updated, errors });
    }

    if (!index.has("name") || !index.has("price") || !index.has("pricing mode")) {
      return NextResponse.json({ error: "Product CSV needs Name, Price and Pricing Mode columns." }, { status: 400 });
    }
    const existingProducts = await db.query.products.findMany({
      where: eq(products.storeId, store.id),
      columns: { id: true, name: true, pricingMode: true, pricingKind: true, trackUnits: true },
    });
    const existingById = new Map(existingProducts.map((product) => [product.id, product]));
    const byName = new Map(existingProducts.map((product) => [product.name.trim().toLowerCase(), product.id]));
    const existingIds = new Set(existingProducts.map((product) => product.id));
    let created = 0;
    let updated = 0;
    const errors: Array<{ row: number; message: string }> = [];

    await db.transaction(async (tx) => {
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const name = value(row, "name");
        const importedId = value(row, "product id");
        const price = Number(value(row, "price"));
        const mode = value(row, "pricing mode").toLowerCase();
        const quantityRaw = value(row, "quantity");
        const quantity = quantityRaw ? Number(quantityRaw) : 1;
        const depositRaw = value(row, "deposit");
        const deposit = depositRaw ? Number(depositRaw) : 0;
        const statusValue = value(row, "status").toLowerCase();
        const status = ["draft", "active", "archived"].includes(statusValue) ? statusValue as "draft" | "active" | "archived" : "active";
        if (!name || !Number.isFinite(price) || price < 0 || !["hour", "day", "week"].includes(mode) ||
            !Number.isInteger(quantity) || quantity < 0 || !Number.isFinite(deposit) || deposit < 0) {
          errors.push({ row: i + 2, message: "Name, Price, Pricing Mode, Quantity or Deposit is invalid." });
          continue;
        }
        const pricingMode = mode as "hour" | "day" | "week";
        const values = { name, price: price.toFixed(2), deposit: deposit.toFixed(2), pricingMode, status, updatedAt: new Date() };
        const existingId = (importedId && existingIds.has(importedId) ? importedId : undefined) || byName.get(name.toLowerCase());
        if (existingId) {
          // v3: a duration product prices from its base period (pricingOf: pricingModeToMinutes),
          // so a changed mode moves it along; a fixed-price product has none. Unit tracking counts
          // the stock from the units -- the quantity column is written for the others only.
          const current = existingById.get(existingId);
          const modeChanged = current ? current.pricingMode !== pricingMode : false;
          await tx.update(products).set({
            ...values,
            ...(current?.trackUnits ? {} : { quantity }),
            ...(modeChanged && current?.pricingKind !== "fixed" ? { basePeriodMinutes: pricingModeToMinutes(pricingMode) } : {}),
          }).where(and(eq(products.id, existingId), eq(products.storeId, store.id)));
          updated++;
        } else {
          const id = nanoid();
          // v3: as createProduct inserts one -- a slug for its address, the base period of its mode.
          await tx.insert(products).values({
            id, storeId: store.id, ...values, quantity,
            slug: await nextProductSlug(tx, store.id, name),
            basePeriodMinutes: pricingModeToMinutes(pricingMode),
            pricingKind: "duration", stockKind: "returnable",
          });
          byName.set(name.toLowerCase(), id);
          existingIds.add(id);
          created++;
        }
      }
    });
    return NextResponse.json({ created, updated, errors });
  } catch (error) {
    // Einzelheiten (SQL, Schluesselnamen, Treibertext) nur ins Protokoll;
    // nach aussen gehen allein die Formfehler der Datei selbst.
    console.error("[import] CSV import failed", { storeId: store.id, type, error });
    return NextResponse.json({ error: publicCsvImportError(error) }, { status: 400 });
  }
}
