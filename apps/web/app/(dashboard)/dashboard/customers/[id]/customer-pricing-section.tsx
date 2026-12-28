"use client";

import { useState, useTransition } from "react";

import { useRouter } from "next/navigation";

import { useTranslations } from "next-intl";

import { Button, Input, Label, Switch, toastManager } from "@louez/ui";

import { getErrorMessageKey } from "@/lib/utils/util.error-message";

import { ReadingSection } from "../../reservations/[id]/reservation-reading-sections";
import { updateCustomerPricing } from "../actions";

/** Elvis (0082/0083/0102): what the section shows and saves. */
export interface CustomerPricingValues {
  isRegularCustomer: boolean;
  customerGroup: string;
  groupDiscountPercent: string;
  depositAmountOverride: string;
  productPriceOverrides: Record<string, string>;
}

export interface CustomerPricingProduct {
  id: string;
  name: string;
  price: string;
  pricingMode: string | null;
}

interface CustomerPricingSectionProps {
  customerId: string;
  values: CustomerPricingValues;
  products: CustomerPricingProduct[];
  /** manage_settings: without it the section is read only, as on elvis.9. */
  canEdit: boolean;
}

/**
 * Elvis: Stammkunde, Kundengruppe mit Rabatt, eigene Kaution und Preis je
 * Mietobjekt, gespeichert fuer sich (die Kundenkarte von v3 schreibt diese
 * Spalten nie). Leere Felder: kein Kundenpreis, Produktkaution.
 */
export const CustomerPricingSection = ({
  customerId,
  values,
  products,
  canEdit,
}: CustomerPricingSectionProps) => {
  const t = useTranslations("dashboard.customers.form");
  const tCustomers = useTranslations("dashboard.customers");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [saved, setSaved] = useState(values);
  const [draft, setDraft] = useState(values);
  const [isPending, startTransition] = useTransition();
  const isDirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const handleSave = () => {
    startTransition(async () => {
      const result = await updateCustomerPricing(customerId, {
        isRegularCustomer: draft.isRegularCustomer,
        customerGroup: draft.customerGroup,
        groupDiscountPercent:
          draft.groupDiscountPercent.trim() === ""
            ? undefined
            : Number(draft.groupDiscountPercent.replace(",", ".")),
        depositAmountOverride: draft.depositAmountOverride,
        productPriceOverrides: draft.productPriceOverrides,
      });
      if ("error" in result && result.error) {
        const key = getErrorMessageKey(result.error);
        toastManager.add({
          title: tErrors.has(key) ? tErrors(key) : tErrors("generic"),
          type: "error",
        });
        return;
      }
      setSaved(draft);
      toastManager.add({ title: tCustomers("detail.sectionSaved"), type: "success" });
      router.refresh();
    });
  };

  return (
    <ReadingSection id="customer-pricing" title={t("pricingTitle")}>
      <div className="space-y-l" data-attr="customer-pricing">
        <p className="text-body-m text-muted-foreground">{t("pricingDescription")}</p>

        <div className="flex items-start justify-between gap-l">
          <div className="space-y-xs">
            <Label htmlFor="customer-regular">{t("regularCustomer")}</Label>
            <p className="text-body-s text-muted-foreground">{t("regularCustomerDescription")}</p>
          </div>
          <Switch
            id="customer-regular"
            checked={draft.isRegularCustomer}
            disabled={!canEdit}
            onCheckedChange={(checked) =>
              setDraft((current) => ({ ...current, isRegularCustomer: checked === true }))
            }
          />
        </div>

        <div className="grid gap-l sm:grid-cols-2">
          <div className="space-y-s">
            <Label htmlFor="customer-group">{t("customerGroup")}</Label>
            <Input
              id="customer-group"
              value={draft.customerGroup}
              disabled={!canEdit}
              placeholder={t("customerGroupPlaceholder")}
              onChange={(event) =>
                setDraft((current) => ({ ...current, customerGroup: event.target.value }))
              }
            />
          </div>
          <div className="space-y-s">
            <Label htmlFor="customer-group-discount">{t("groupDiscountPercent")}</Label>
            <Input
              id="customer-group-discount"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={draft.groupDiscountPercent}
              disabled={!canEdit || !draft.customerGroup.trim()}
              onChange={(event) =>
                setDraft((current) => ({ ...current, groupDiscountPercent: event.target.value }))
              }
            />
          </div>
        </div>

        <div className="space-y-s">
          <Label htmlFor="customer-deposit-override">{t("depositAmountOverride")}</Label>
          <Input
            id="customer-deposit-override"
            type="number"
            min="0"
            step="0.01"
            value={draft.depositAmountOverride}
            disabled={!canEdit}
            placeholder={t("depositAmountOverridePlaceholder")}
            onChange={(event) =>
              setDraft((current) => ({ ...current, depositAmountOverride: event.target.value }))
            }
          />
        </div>

        {products.length > 0 && (
          <div className="space-y-s">
            <p className="text-body-m font-medium">{t("individualPrices")}</p>
            {products.map((product) => (
              <div
                key={product.id}
                className="grid items-center gap-s sm:grid-cols-[minmax(0,1fr)_12rem]"
              >
                <Label htmlFor={`customer-price-${product.id}`} className="font-normal">
                  {product.name}
                </Label>
                <Input
                  id={`customer-price-${product.id}`}
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={!canEdit}
                  placeholder={`${product.price} / ${product.pricingMode ?? "day"}`}
                  value={draft.productPriceOverrides[product.id] ?? ""}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      productPriceOverrides: {
                        ...current.productPriceOverrides,
                        [product.id]: event.target.value,
                      },
                    }))
                  }
                />
              </div>
            ))}
          </div>
        )}

        {canEdit && isDirty && (
          <div className="flex justify-end gap-s">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={() => setDraft(saved)}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="button" size="sm" isPending={isPending} onClick={handleSave}>
              {tCommon("save")}
            </Button>
          </div>
        )}
      </div>
    </ReadingSection>
  );
};
