/** Minimal customer shape shared by the dashboard customer picker and quick-create dialog. */
export interface DashboardCustomer {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  /** A business customer is shown by its company, the person second. */
  customerType?: "individual" | "business";
  companyName?: string | null;
  /** Elvis (0082/0083): prices and deposit of this customer, when the list carries them. */
  groupDiscountPercent?: string | null;
  productPriceOverrides?: Record<string, string> | null;
  depositAmountOverride?: string | null;
}
