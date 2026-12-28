"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { useTranslations } from "next-intl";

import { Button } from "@louez/ui";

import { markInvoicePaymentPaid } from "./actions";

/**
 * Eine offene Forderung als bezahlt verbuchen. Aendert nur den Zahlungsstand;
 * die Rechnung selbst bleibt unangetastet.
 */
export function MarkPaidButton({ paymentId }: { paymentId: string }) {
  const t = useTranslations("dashboard.invoices");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [fehler, setFehler] = useState(false);

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          setFehler(false);
          const result = await markInvoicePaymentPaid(paymentId);
          if ("error" in result) {
            setFehler(true);
            return;
          }
          router.refresh();
        })
      }
    >
      {fehler ? t("markPaidError") : pending ? t("markPaidPending") : t("markPaid")}
    </Button>
  );
}
