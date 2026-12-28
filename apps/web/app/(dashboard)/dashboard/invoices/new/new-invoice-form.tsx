"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { useTranslations } from "next-intl";

import { Button, Card, CardContent, Checkbox, Input, Label, ToggleGroup, ToggleGroupItem } from "@louez/ui";
import { formatCurrency } from "@louez/utils";

import {
  type InvoiceDraftLine,
  type InvoicePaymentMethod,
  draftTotalCents,
  emptyLine,
  lineTotalCents,
  validateInvoiceDraft,
} from "@/lib/invoicing/invoice-draft";

import { createInvoiceFromDraft } from "../actions";

type KundeOption = { id: string; label: string };
type ProduktOption = { id: string; label: string; unitPrice: number };

type NewInvoiceFormProps = {
  customers: KundeOption[];
  /** Optional: Katalogprodukte; die Auswahl fuellt Bezeichnung und Einzelpreis der Position. */
  products?: ProduktOption[];
  currency: string;
};

/**
 * Das Rechnungsformular. Es sieht aus wie ein Rechnungsblock: Kunde, Datum,
 * Positionen, Zahlungsart. Dass darunter eine Buchung entsteht, merkt
 * niemand -- das Wort kommt hier nicht vor.
 */
export function NewInvoiceForm({ customers, products = [], currency }: NewInvoiceFormProps) {
  const t = useTranslations("dashboard.invoices.new");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [customerId, setCustomerId] = useState("");
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lines, setLines] = useState<InvoiceDraftLine[]>([emptyLine()]);
  const [method, setMethod] = useState<InvoicePaymentMethod>("transfer");
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [sendEmail, setSendEmail] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);

  const draft = { customerId, lines, method, alreadyPaid };
  const issues = validateInvoiceDraft(draft);
  const totalCents = draftTotalCents(lines);

  const setLine = (index: number, patch: Partial<InvoiceDraftLine>) =>
    setLines((alt) => alt.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  const absenden = () => {
    setFehler(null);
    if (issues.length > 0) {
      setFehler(t(`issues.${issues[0]}`));
      return;
    }
    startTransition(async () => {
      const result = await createInvoiceFromDraft({ ...draft, issueDate, sendEmail });
      if ("error" in result) {
        // Die Buchungsnummer mitnennen, falls ein halber Vorgang entstand --
        // ein stiller Fehlschlag waere hier das Schlimmste.
        setFehler(
          result.reservationId
            ? t("errorWithReservation", { reservation: result.reservationId })
            : t("error"),
        );
        return;
      }
      router.push("/dashboard/invoices");
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="customer">{t("customer")}</Label>
              <select
                id="customer"
                value={customerId}
                onChange={(event) => setCustomerId(event.target.value)}
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              >
                <option value="">{t("customerPlaceholder")}</option>
                {customers.map((kunde) => (
                  <option key={kunde.id} value={kunde.id}>
                    {kunde.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="issueDate">{t("issueDate")}</Label>
              <Input
                id="issueDate"
                type="date"
                value={issueDate}
                onChange={(event) => setIssueDate(event.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <Label>{t("lines")}</Label>
          {lines.map((line, index) => (
            <div key={index} className="grid items-end gap-3 sm:grid-cols-[1fr_7rem_8rem_7rem_auto]">
              <div className="space-y-1.5">
                <Label className="text-muted-foreground text-xs">{t("lineDescription")}</Label>
                {products.length > 0 ? (
                  <select
                    aria-label={t("lineProduct")}
                    data-elvis="invoice-line-product"
                    className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                    value=""
                    onChange={(event) => {
                      const produkt = products.find((p) => p.id === event.target.value);
                      if (produkt) {
                        setLine(index, {
                          description: produkt.label,
                          unitPrice: Number.isFinite(produkt.unitPrice) ? produkt.unitPrice : line.unitPrice,
                        });
                      }
                    }}
                  >
                    <option value="">{t("lineProductPlaceholder")}</option>
                    {products.map((produkt) => (
                      <option key={produkt.id} value={produkt.id}>
                        {produkt.label} · {formatCurrency(produkt.unitPrice, currency)}
                      </option>
                    ))}
                  </select>
                ) : null}
                <Input
                  value={line.description}
                  placeholder={t("linePlaceholder")}
                  onChange={(event) => setLine(index, { description: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-muted-foreground text-xs">{t("lineQuantity")}</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  // Menge frei eintippbar, auch Kilometer mit Komma (12.5 km); "1" liess nur ganze Zahlen gelten.
                  step="any"
                  value={line.quantity}
                  onChange={(event) => setLine(index, { quantity: Number(event.target.value) })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-muted-foreground text-xs">{t("lineUnitPrice")}</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.05"
                  value={line.unitPrice}
                  onChange={(event) => setLine(index, { unitPrice: Number(event.target.value) })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-muted-foreground text-xs">{t("lineTotal")}</Label>
                <div className="h-9 px-1 text-sm leading-9 tabular-nums">
                  {formatCurrency(lineTotalCents(line) / 100, currency)}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={lines.length === 1}
                onClick={() => setLines((alt) => alt.filter((_, i) => i !== index))}
              >
                {t("removeLine")}
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setLines((alt) => [...alt, emptyLine()])}>
            {t("addLine")}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="space-y-1.5">
            <Label>{t("method")}</Label>
            <ToggleGroup
              className="w-full"
              value={[method]}
              onValueChange={(werte) => {
                const gewaehlt = werte[0] as InvoicePaymentMethod | undefined;
                if (gewaehlt) setMethod(gewaehlt);
              }}
            >
              <ToggleGroupItem className="flex-1" value="transfer">
                {t("methodTransfer")}
              </ToggleGroupItem>
              <ToggleGroupItem className="flex-1" value="cash">
                {t("methodCash")}
              </ToggleGroupItem>
              <ToggleGroupItem className="flex-1" value="twint">
                {t("methodTwint")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="flex items-center space-x-2">
            <Checkbox
              id="alreadyPaid"
              checked={alreadyPaid}
              onCheckedChange={(checked) => setAlreadyPaid(checked === true)}
            />
            <label htmlFor="alreadyPaid" className="cursor-pointer text-sm">
              {t("alreadyPaid")}
            </label>
          </div>

          <div className="flex items-center space-x-2">
            <Checkbox
              id="sendEmail"
              checked={sendEmail}
              onCheckedChange={(checked) => setSendEmail(checked === true)}
            />
            <label htmlFor="sendEmail" className="cursor-pointer text-sm">
              {t("sendEmail")}
            </label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
          <span className="text-sm">
            {t("total")}{" "}
            <strong className="tabular-nums">{formatCurrency(totalCents / 100, currency)}</strong>
            <span className="text-muted-foreground ml-2">{t("vatNote")}</span>
          </span>
          <Button onClick={absenden} disabled={pending || issues.length > 0}>
            {pending ? t("submitting") : t("submit")}
          </Button>
        </CardContent>
      </Card>

      {fehler ? <p className="text-destructive text-sm">{fehler}</p> : null}
    </div>
  );
}
