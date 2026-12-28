"use client";

import { useTranslations } from "next-intl";

import { Radio, RadioGroup } from "@louez/ui";
import { cn } from "@louez/utils";

import type { DepositPaymentMethod, RentPaymentMethod } from "../checkout.types";

interface CheckoutPaymentChoiceProps {
  rentPaymentMethod: RentPaymentMethod;
  depositPaymentMethod: DepositPaymentMethod;
  depositAmount: string;
  onRentChange: (value: RentPaymentMethod) => void;
  onDepositChange: (value: DepositPaymentMethod) => void;
  /** Hides the deposit block when the cart carries no deposit at all. */
  hasDeposit: boolean;
}

/** The radio group hands back an unknown value; narrow it before using it. */
const isRentPaymentMethod = (value: unknown): value is RentPaymentMethod =>
  value === "online" || value === "cash";

const isDepositPaymentMethod = (value: unknown): value is DepositPaymentMethod =>
  value === "card" || value === "cash";

const OptionCard = ({
  value,
  label,
  hint,
  isSelected,
}: {
  value: string;
  label: string;
  hint: string;
  isSelected: boolean;
}) => (
  <label
    data-payment-choice={value}
    className={cn(
      "flex cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-sm transition-colors duration-150 motion-reduce:transition-none",
      isSelected ? "border-foreground bg-muted" : "hover:bg-accent",
    )}
  >
    <span className="flex items-center gap-2 font-medium">
      <Radio value={value} />
      {label}
    </span>
    <span className="text-muted-foreground ps-6 text-xs">{hint}</span>
  </label>
);

/**
 * How the customer pays. Two independent choices: the rent, and the deposit.
 *
 * Renting in cash means there is no payment step at all -- the booking becomes
 * a reservation the vendor confirms by hand. The deposit stays its own
 * question because a card hold is the only cover against a no-show, so it is
 * pre-selected even for a cash rental; the customer can still change it.
 */
export const CheckoutPaymentChoice = ({
  rentPaymentMethod,
  depositPaymentMethod,
  depositAmount,
  onRentChange,
  onDepositChange,
  hasDeposit,
}: CheckoutPaymentChoiceProps) => {
  const t = useTranslations("storefront.checkout.payment");

  return (
    <div className="flex flex-col gap-4 rounded-2xl border p-4">
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{t("rentTitle")}</p>
        <RadioGroup
          name="rent-payment-method"
          aria-label={t("rentTitle")}
          value={rentPaymentMethod}
          onValueChange={(value) => {
            if (isRentPaymentMethod(value)) onRentChange(value);
          }}
          className="grid gap-2 sm:grid-cols-2"
        >
          <OptionCard
            value="online"
            label={t("rentOnline")}
            hint={t("rentOnlineHint")}
            isSelected={rentPaymentMethod === "online"}
          />
          <OptionCard
            value="cash"
            label={t("rentCash")}
            hint={t("rentCashHint")}
            isSelected={rentPaymentMethod === "cash"}
          />
        </RadioGroup>
        {rentPaymentMethod === "cash" && (
          <p className="text-muted-foreground text-xs">{t("rentCashNotice")}</p>
        )}
      </div>

      {hasDeposit && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{t("depositTitle", { amount: depositAmount })}</p>
          <RadioGroup
            name="deposit-payment-method"
            aria-label={t("depositTitle", { amount: depositAmount })}
            value={depositPaymentMethod}
            onValueChange={(value) => {
              if (isDepositPaymentMethod(value)) onDepositChange(value);
            }}
            className="grid gap-2 sm:grid-cols-2"
          >
            <OptionCard
              value="card"
              label={t("depositCard")}
              hint={t("depositCardHint")}
              isSelected={depositPaymentMethod === "card"}
            />
            <OptionCard
              value="cash"
              label={t("depositCash")}
              hint={t("depositCashHint")}
              isSelected={depositPaymentMethod === "cash"}
            />
          </RadioGroup>
        </div>
      )}
    </div>
  );
};
