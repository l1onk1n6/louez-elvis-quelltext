"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";

import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  toastManager,
} from "@louez/ui";
import { cn, formatCurrency } from "@louez/utils";

import { invalidateReservationAll } from "@/lib/orpc/invalidation";

import {
  getReservationInvoiceSendPreview,
  sendReservationInvoice,
  type SendableInvoice,
} from "./send-invoice-actions";

interface SendInvoiceDialogProps {
  reservationId: string;
  onClose: () => void;
}

/**
 * Elvis (elvis.8): «Rechnung senden». Zeigt vor dem Versand Empfaenger, Rechnungsnummer und
 * Betrag; bei mehreren Rechnungen wird eine gewaehlt, bei einer steht sie fest. Ohne
 * zustellbare Adresse sagt der Dialog es und bietet keinen Versand an.
 */
export const SendInvoiceDialog = ({ reservationId, onClose }: SendInvoiceDialogProps) => {
  const t = useTranslations("dashboard.reservations.invoiceSend");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [state, setState] = useState<
    | { phase: "loading" }
    | { phase: "error"; message: string }
    | { phase: "ready"; recipient: string | null; invoices: SendableInvoice[] }
  >({ phase: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    void getReservationInvoiceSendPreview(reservationId).then((preview) => {
      if (!alive) return;
      if ("error" in preview) {
        setState({ phase: "error", message: tErrors(preview.error.replace("errors.", "")) });
        return;
      }
      setState({ phase: "ready", recipient: preview.recipient, invoices: preview.invoices });
      // The newest invoice first chosen: the one just made is the one usually sent.
      setSelected(preview.invoices.at(-1)?.id ?? null);
    });
    return () => {
      alive = false;
    };
  }, [reservationId, tErrors]);

  const invoice =
    state.phase === "ready" ? (state.invoices.find((row) => row.id === selected) ?? null) : null;
  const canSend = state.phase === "ready" && Boolean(state.recipient) && Boolean(invoice);

  const send = async () => {
    if (!invoice || state.phase !== "ready" || !state.recipient) return;
    setSending(true);
    try {
      const result = await sendReservationInvoice(reservationId, invoice.id);
      if ("error" in result) {
        toastManager.add({ title: tErrors(result.error.replace("errors.", "")), type: "error" });
        return;
      }
      toastManager.add({
        title: t("sent", { number: result.number, to: result.to }),
        type: "success",
      });
      await invalidateReservationAll(queryClient, reservationId);
      router.refresh();
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-sm" data-elvis-send-invoice>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {state.phase === "loading" ? (
            <p className="text-body-m text-muted-foreground">…</p>
          ) : state.phase === "error" ? (
            <p className="text-body-m text-destructive">{state.message}</p>
          ) : (
            <div className="space-y-l">
              {state.invoices.length > 1 ? (
                <fieldset className="space-y-s">
                  <legend className="text-body-m font-medium">{t("choose")}</legend>
                  {state.invoices.map((row) => (
                    <label
                      key={row.id}
                      className={cn(
                        "flex min-h-11 cursor-pointer items-center gap-m rounded-md border px-m py-s",
                        row.id === selected && "border-primary",
                      )}
                    >
                      <input
                        type="radio"
                        name="send-invoice"
                        value={row.id}
                        checked={row.id === selected}
                        onChange={() => setSelected(row.id)}
                      />
                      <span className="font-data text-body-m">{row.number}</span>
                      <span className="ms-auto text-body-m tabular-nums">
                        {formatCurrency(Number(row.totalInclTax), row.currency)}
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-l gap-y-s text-body-m">
                <dt className="text-muted-foreground">{t("recipient")}</dt>
                <dd className="break-all" data-elvis-send-invoice-to>
                  {state.recipient ?? "–"}
                </dd>
                <dt className="text-muted-foreground">{t("invoice")}</dt>
                <dd className="font-data" data-elvis-send-invoice-number>
                  {invoice?.number ?? "–"}
                </dd>
                <dt className="text-muted-foreground">{t("amount")}</dt>
                <dd className="tabular-nums" data-elvis-send-invoice-amount>
                  {invoice ? formatCurrency(Number(invoice.totalInclTax), invoice.currency) : "–"}
                </dd>
              </dl>
              {invoice ? (
                <p className="text-body-s text-muted-foreground">
                  {invoice.open ? t("open") : t("paid")}
                </p>
              ) : null}
              {!state.recipient ? (
                <p className="text-body-m text-destructive" data-elvis-send-invoice-no-email>
                  {t("noEmail")}
                </p>
              ) : null}
              {state.invoices.length === 0 ? (
                <p className="text-body-m text-destructive">{t("noInvoice")}</p>
              ) : null}
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button data-dismiss variant="ghost" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button onClick={() => void send()} disabled={!canSend} isPending={sending}>
            {t("confirm")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
};
