import {
  applyCustomerRentalPricing,
  priceCatalogLine,
  type AppliedCustomerPricing,
  type CustomerRentalPricing,
  type PricedCatalogLine,
  type PricingCatalog,
  type PricingCatalogLineInput,
  type PricingCatalogProduct,
} from "./catalogue-line-pricing";
import type { PricingBreakdown, ProductTaxSettings } from "@louez/types";
import type { ReservationItemTaxFields } from "./reservation-totals";

export interface PricedCartLine extends PricedCatalogLine {
  /** Product name from the catalog, used in stock and Stripe messages. */
  productName: string;
  taxSettings: ProductTaxSettings | null;
  /** Elvis: the customer's price or group discount this line applied (0082). */
  customerPricing?: AppliedCustomerPricing;
}

export interface PricedCart {
  lines: PricedCartLine[];
  /** Sum of the line subtotals (insurance and delivery excluded). */
  subtotal: number;
  totalDeposit: number;
}

export type PriceCartResult =
  | { ok: true; cart: PricedCart }
  | { ok: false; missingProductId: string };

/** One line priced from its catalogue entry, as the checkout prices it, the promotion in force at `now` included. */
export const priceCartLine = (
  product: PricingCatalogProduct,
  line: PricingCatalogLineInput,
  now: Date,
  customerPricing?: CustomerRentalPricing | null,
): PricedCartLine => ({
  ...applyCustomerRentalPricing(priceCatalogLine(product, line, now), customerPricing),
  productName: product.name,
  taxSettings: product.taxSettings,
});

/** Price every line from the batch catalog; the first unknown product aborts. */
export const priceCart = ({
  catalog,
  lines,
  customerPricing,
  now = new Date(),
}: {
  catalog: PricingCatalog;
  lines: PricingCatalogLineInput[];
  /** Elvis: the booking customer's prices (individual price first, else group discount). */
  customerPricing?: CustomerRentalPricing | null;
  now?: Date;
}): PriceCartResult => {
  const pricedLines: PricedCartLine[] = [];
  let subtotal = 0;
  let totalDeposit = 0;

  for (const line of lines) {
    const product = catalog.get(line.productId);
    if (!product) {
      return { ok: false, missingProductId: line.productId };
    }

    const priced = priceCartLine(product, line, now, customerPricing);
    pricedLines.push(priced);
    subtotal += priced.subtotal;
    totalDeposit += priced.totalDeposit;
  }

  return { ok: true, cart: { lines: pricedLines, subtotal, totalDeposit } };
};

export {
  computeReservationTotals,
  DELIVERY_TAX_LINE_ID,
  getItemTaxLineId,
  getReservationItemTaxFields,
  INSURANCE_TAX_LINE_ID,
  type ReservationItemTaxFields,
  type ReservationTotals,
  type TaxedLine,
} from "./reservation-totals";

/**
 * The checkout's pricing breakdown of a line, written on every line it
 * prices (slice 9): the promotion its price applied, `null` when none did,
 * and the tax figures. The checkout and the API's creation write the same.
 */
export const checkoutLineBreakdown = (
  product: Pick<PricingCatalogProduct, "price" | "pricingMode"> | undefined,
  line: PricedCartLine,
  tax: ReservationItemTaxFields,
): PricingBreakdown => ({
  basePrice: product?.price ?? line.unitPrice,
  effectivePrice: line.unitPrice,
  duration: line.duration,
  pricingMode: product?.pricingMode ?? "day",
  pricingKind: line.pricingKind,
  discountPercent: line.customerPricing?.discountPercent ?? line.promotion?.percentage ?? null,
  discountAmount: line.customerPricing?.discountAmount ?? line.promotion?.discountAmount ?? 0,
  tierApplied: null,
  promotion: line.promotion ?? null,
  // Elvis: a customer's own price is shown as a set price, its catalogue price the reference.
  ...(line.customerPricing?.source === "individual"
    ? { isManualOverride: true, originalPrice: line.customerPricing.originalUnitPrice }
    : {}),
  taxRate: tax.taxRate,
  taxAmount: tax.taxAmount,
  subtotalExclTax: tax.totalExclTax,
  subtotalInclTax:
    tax.totalExclTax !== null && tax.taxAmount !== null
      ? tax.totalExclTax + tax.taxAmount
      : line.subtotal,
  // An unpromoted line kept no breakdown before: this one records its facts only.
  ...(line.promotion || line.customerPricing ? {} : { factsOnly: true as const }),
});

/**
 * A line priced from the catalogue as it is stored, by every writer that
 * creates one: the checkout, the API's creation and the dashboard's creation
 * and edit. Its unit price and total as the pricing gave them, to the cent,
 * never rounded to the currency's minor unit (a ¥101 line at 50 % stores
 * 50.50; M4), its breakdown (`checkoutLineBreakdown`) and its tax figures.
 */
export const catalogueLineValues = (
  product: Pick<PricingCatalogProduct, "price" | "pricingMode"> | undefined,
  line: PricedCartLine,
  tax: ReservationItemTaxFields,
) => ({
  unitPrice: line.unitPrice.toFixed(2),
  depositPerUnit: line.depositPerUnit.toFixed(2),
  totalPrice: line.subtotal.toFixed(2),
  pricingBreakdown: checkoutLineBreakdown(product, line, tax),
  taxRate: tax.taxRate?.toFixed(2) ?? null,
  taxAmount: tax.taxAmount?.toFixed(2) ?? null,
  priceExclTax: tax.priceExclTax?.toFixed(2) ?? null,
  totalExclTax: tax.totalExclTax?.toFixed(2) ?? null,
  taxExempt: false,
});
