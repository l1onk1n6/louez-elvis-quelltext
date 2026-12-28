"use client";

import { useEffect, useState, useTransition } from "react";
import { QRCodeSVG } from "qrcode.react";

import { Button } from "@louez/ui";

import { PdfDownloadButton } from "@/components/documents/pdf-download-button";

import type { TwintRentalPayment } from "@/lib/invoicing/twint-rental-payment";
import { prepareStammkundenTwintPayment } from "./actions";

function useAbsoluteTwintPaymentUrl(path: string | null) {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return origin && path ? new URL(path, origin).href : "";
}

interface TwintRentalPaymentPanelProps {
  token: string;
  storeSlug: string;
  initialPayment: TwintRentalPayment;
}

export const TwintRentalPaymentPanel = ({ token, storeSlug, initialPayment }: TwintRentalPaymentPanelProps) => {
  const [payment, setPayment] = useState(initialPayment);
  const [isPending, startTransition] = useTransition();

  const absolutePaymentUrl = useAbsoluteTwintPaymentUrl(payment.status === "ready" ? payment.url : null);
  if (payment.status === "settled" && !payment.invoiceId) return null;
  const invoiceHref = payment.status !== "unavailable" && payment.invoiceId
    ? "/api/storefront/" + encodeURIComponent(storeSlug) + "/stammkundenmiete/" + encodeURIComponent(token) + "/documents/invoice-" + payment.invoiceId
    : null;

  return (
    <section className="space-y-3 rounded-xl border p-5">
      <h2 className="font-semibold">{payment.status === "settled" ? "Rechnung" : "Mit TWINT bezahlen"}</h2>
      {invoiceHref && <PdfDownloadButton href={invoiceHref} filename="Rechnung.pdf">Rechnung öffnen</PdfDownloadButton>}
      {payment.status === "ready" ? (
        <>
          <p className="text-sm text-muted-foreground">Zahlungszweck: {payment.purpose}</p>
          <p className="text-sm font-semibold">Betrag: CHF {payment.amount}</p>
          <a
            href={payment.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-3 rounded-md bg-black px-4 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <img src="/images/twint-logo.svg" alt="" className="h-5 w-auto" />
            In TWINT öffnen
          </a>
          {absolutePaymentUrl && <div className="rounded-md bg-white p-3 [@media(any-pointer:coarse)]:hidden">
            <QRCodeSVG value={absolutePaymentUrl} size={208} marginSize={4} title="TWINT-Zahlungslink scannen" />
          </div>}
          <Button variant="ghost" disabled={isPending} onClick={() => startTransition(async () => {
            setPayment(await prepareStammkundenTwintPayment(storeSlug, token));
          })}>Zahlungslink aktualisieren</Button>
        </>
      ) : payment.status === "unavailable" ? (
        <>
          <p role="status" className="text-sm text-muted-foreground">Der Zahlungslink ist noch nicht verfügbar.</p>
          <Button variant="outline" disabled={isPending} onClick={() => startTransition(async () => {
            setPayment(await prepareStammkundenTwintPayment(storeSlug, token));
          })}>
            {isPending ? "Wird geladen …" : "Zahlungslink laden"}
          </Button>
        </>
      ) : null}
    </section>
  );
};
