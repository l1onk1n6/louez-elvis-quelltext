"use client";
import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@louez/ui";
import { AlertTriangle, Copy, Download, Share2, X } from "lucide-react";
import { assignFastTrackProduct, convertFastTrackRequest, createFastTrackRequest, getFastTrackPriceComparison, issueCustomerIntakeLink, removeFastTrackHold, setFastTrackPeriod } from "./actions";
import { isOpenFastTrackPeriod, OPEN_PERIOD_LABEL } from "@/lib/fast-track/period";
import { copyText } from "@/lib/util.clipboard";
interface Props {
  products: { id: string; name: string; categoryName: string | null }[];
  categories: { id: string; name: string }[];
  customers: { id: string; firstName: string; lastName: string; email: string; phone: string | null }[];
  requests: { id: string; vehicleCategory: string | null; productName: string; productId: string | null; customerName: string; customerId: string | null; customerEmail: string | null; customerPhone: string | null; customerAddress: string | null; customerPostalCode: string | null; customerCity: string | null; customerCountry: string | null; customerBirthDate: string | null; creatorName: string | null; startDate: Date; endDate: Date; hasDocuments: boolean; intakeSubmitted: boolean; hasSubmittedContact: boolean; driverLicenseDeferred: boolean }[];
}
export function FastTrackForm({ products, categories, customers, requests }: Props) {
  const t = useTranslations("fastTrack");
  const router = useRouter();
  const [vehicleCategory, setVehicleCategory] = useState("");
  const [startDate, setStartDate] = useState(""); const [endDate, setEndDate] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [message, setMessage] = useState(""); const [isPending, startTransition] = useTransition();
  const [intakeLink, setIntakeLink] = useState("");
  const [assignment, setAssignment] = useState<Record<string, string>>({});
  const [priceComparisons, setPriceComparisons] = useState<Record<string, { kind: "same" | "upgrade" | "downgrade"; selectedPrice: number; requestedCategoryPrice: number } | null>>({});
  const [upgradePricing, setUpgradePricing] = useState<Record<string, "customer_pays" | "requested_category_price" | "">>({});
  const [contactReviewed, setContactReviewed] = useState<Record<string, boolean>>({});
  const [assignmentMessage, setAssignmentMessage] = useState("");
  const [creating, setCreating] = useState(false);
  const [periodDraft, setPeriodDraft] = useState<Record<string, { start: string; end: string }>>({});
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  useEffect(() => {
    let cancelled = false;
    for (const request of requests) {
      const productId = request.productId ?? "";
      if (!productId) continue;
      const selectedProduct = products.find((product) => product.id === productId);
      if (!request.vehicleCategory || selectedProduct?.categoryName === request.vehicleCategory) {
        setPriceComparisons((current) => ({ ...current, [request.id]: { kind: "same", selectedPrice: 0, requestedCategoryPrice: 0 } }));
        continue;
      }
      void getFastTrackPriceComparison(request.id, productId).then((result) => {
        if (cancelled) return;
        setPriceComparisons((current) => ({
          ...current,
          [request.id]: "kind" in result && result.kind ? { kind: result.kind, selectedPrice: result.selectedPrice, requestedCategoryPrice: result.requestedCategoryPrice } : null,
        }));
      });
    }
    return () => { cancelled = true; };
  }, [requests, products]);
  const updateAssignment = (requestId: string, productId: string) => {
    setAssignment((current) => ({ ...current, [requestId]: productId }));
    setUpgradePricing((current) => ({ ...current, [requestId]: "" }));
    setPriceComparisons((current) => ({ ...current, [requestId]: null }));
    if (!productId) return;
    const request = requests.find((entry) => entry.id === requestId);
    const selectedProduct = products.find((product) => product.id === productId);
    if (request && (!request.vehicleCategory || selectedProduct?.categoryName === request.vehicleCategory)) {
      setPriceComparisons((current) => ({ ...current, [requestId]: { kind: "same", selectedPrice: 0, requestedCategoryPrice: 0 } }));
      return;
    }
    void getFastTrackPriceComparison(requestId, productId).then((result) => {
      setPriceComparisons((current) => ({ ...current, [requestId]: "kind" in result && result.kind ? { kind: result.kind, selectedPrice: result.selectedPrice, requestedCategoryPrice: result.requestedCategoryPrice } : null }));
    });
  };
  const validDates = Boolean(startDate && endDate && new Date(endDate) > new Date(startDate));
  const categoryName = categories.find((category) => category.id === vehicleCategory)?.name;
  const pdfParams = categoryName && validDates ? new URLSearchParams({ vehicleCategory: categoryName, startDate: new Date(startDate).toISOString(), endDate: new Date(endDate).toISOString() }).toString() : "";
  const pdfUrl = pdfParams ? "/api/dashboard/fast-track/pdf?" + pdfParams : undefined;
  // Elvis (elvis.9): der Link kommt vom Server -- eine Anfragezeile mit Token, Link
  // /rental-intake/<token>. Das Versprechen geht sofort an copyText (Safari verlangt die Geste).
  const CREATE_ERRORS: Record<string, string> = {
    invalidPeriod: "Bitte Beginn und Ende angeben (Ende nach Beginn) – oder beide leer lassen für «nach Absprache».",
    invalidCategory: "Diese Fahrzeugkategorie gibt es nicht mehr.",
    customerNotFound: "Der gewählte Kunde wurde nicht gefunden.",
    unauthorized: "Keine Berechtigung.",
  };
  const handleSend = () => {
    if (creating) return;
    setCreating(true);
    setMessage("");
    const created = createFastTrackRequest({
      vehicleCategory: categoryName ?? null,
      startDate: startDate ? new Date(startDate).toISOString() : null,
      endDate: endDate ? new Date(endDate).toISOString() : null,
      customerId: customerId || null,
    });
    const copied = copyText(created.then((result) => {
      if (!("success" in result)) throw new Error(result.error);
      return result.intakeUrl;
    }));
    void (async () => {
      try {
        const result = await created;
        if (!("success" in result)) { setMessage(CREATE_ERRORS[result.error] ?? "Der Link konnte nicht erstellt werden."); return; }
        setIntakeLink(result.intakeUrl);
        setMessage((await copied.catch(() => false)) ? "Der Link wurde erstellt und in die Zwischenablage kopiert." : "Link erstellt. Kopieren nicht möglich – bitte den Link unten kopieren oder teilen.");
        router.refresh();
      } catch {
        setMessage("Der Link konnte nicht erstellt werden.");
      } finally {
        setCreating(false);
      }
    })();
  };
  const shareLink = () => {
    if (!intakeLink || !canShare) return;
    void navigator.share({ title: "Persönliche Angaben zur Miete", url: intakeLink }).catch(() => undefined);
  };
  return <div className="mx-auto max-w-3xl space-y-6">
    <div><h1 className="text-2xl font-bold tracking-tight">{t("fastTrack")}</h1><p className="text-muted-foreground">{t("fastTrackDescription")}</p></div>
    <Card><CardHeader><CardTitle>{t("fastTrack")}</CardTitle><CardDescription>{t("fastTrackDescription")}</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2"><label className="text-sm font-medium">{t("product")}</label><div className="flex gap-2"><Select value={vehicleCategory} onValueChange={(value) => setVehicleCategory(value ?? "")}><SelectTrigger className="flex-1"><SelectValue placeholder="Optional – alle Kategorien zulassen">{categoryName ?? "Optional – alle Kategorien zulassen"}</SelectValue></SelectTrigger><SelectContent>{categories.map((category) => <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>)}</SelectContent></Select>{vehicleCategory && <Button type="button" variant="outline" onClick={() => setVehicleCategory("")} aria-label="Fahrzeugkategorie entfernen"><X data-slot="icon" />Auswahl entfernen</Button>}</div></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><label className="text-sm font-medium">{t("start")} (optional)</label><input type="datetime-local" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm" /></div>
          <div className="space-y-2"><label className="text-sm font-medium">{t("end")} (optional)</label><input type="datetime-local" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm" /></div>
        </div>
        <select aria-label="Bestehenden Kunden vorbefüllen (optional)" value={customerId} onChange={(event) => setCustomerId(event.target.value)} className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"><option value="">Keinen Kunden vorbefüllen</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.firstName} {customer.lastName} · {customer.email}</option>)}</select>
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
        {intakeLink && <div className="space-y-2 rounded-lg border p-3" data-elvis-intake-link-box><a data-elvis-intake-link className="block break-all text-sm underline" href={intakeLink} target="_blank" rel="noreferrer">{intakeLink}</a><div className="flex flex-wrap gap-2 *:flex-1 sm:*:flex-none"><Button type="button" variant="outline" onClick={() => void copyText(intakeLink).then((ok) => setMessage(ok ? "Link kopiert." : "Kopieren nicht möglich – bitte den Link manuell kopieren."))}><Copy data-slot="icon" />{t("copyIntakeLink")}</Button>{canShare && <Button type="button" variant="outline" onClick={shareLink}><Share2 data-slot="icon" />Teilen</Button>}</div><p className="text-muted-foreground text-xs">Der Link gilt 14 Tage und nur einmal. Die Anfrage steht unten unter «{t("requests")}».</p></div>}
        <div className="flex flex-wrap gap-2">
          {pdfUrl && <Button render={<a href={pdfUrl} target="_blank" rel="noreferrer" />} variant="outline"><Download data-slot="icon" />{t("download")}</Button>}
          <Button type="button" onClick={handleSend} isPending={creating} data-elvis-create-intake-link><Copy data-slot="icon" />Link erstellen</Button>
        </div>
      </CardContent>
    </Card>
    {requests.length > 0 && <Card><CardHeader><CardTitle>{t("requests")}</CardTitle></CardHeader><CardContent className="space-y-3">
      {assignmentMessage && <p role="status" className="text-sm text-muted-foreground">{assignmentMessage}</p>}
      {requests.map((request) => {
        const assignedProductId = assignment[request.id] ?? request.productId ?? "";
        const assignedProduct = products.find((product) => product.id === assignedProductId);
        const priceComparison = priceComparisons[request.id];
        const isUpgrade = priceComparison?.kind === "upgrade";
        const isDowngrade = priceComparison?.kind === "downgrade";
        const selectedUpgradePricing = upgradePricing[request.id] || "";
        return <div key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
        <div className="min-w-0"><p className="font-medium">{request.productName} · {request.customerName}</p><p className="text-muted-foreground text-sm">{request.creatorName || t("fastTrackUnknownUser")} · {isOpenFastTrackPeriod(request.startDate, request.endDate) ? <span data-elvis-open-period>Zeitraum {OPEN_PERIOD_LABEL}</span> : <>{new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(request.startDate))} – {new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(request.endDate))}</>}</p>{isOpenFastTrackPeriod(request.startDate, request.endDate) && <div className="mt-2 grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1fr_auto]" data-elvis-set-period><input aria-label="Beginn" type="datetime-local" value={periodDraft[request.id]?.start ?? ""} onChange={(e) => setPeriodDraft((d) => ({ ...d, [request.id]: { start: e.target.value, end: d[request.id]?.end ?? "" } }))} className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm" /><input aria-label="Ende" type="datetime-local" value={periodDraft[request.id]?.end ?? ""} onChange={(e) => setPeriodDraft((d) => ({ ...d, [request.id]: { start: d[request.id]?.start ?? "", end: e.target.value } }))} className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm" /><Button type="button" variant="outline" disabled={isPending || !periodDraft[request.id]?.start || !periodDraft[request.id]?.end} onClick={() => startTransition(async () => { const draft = periodDraft[request.id]; if (!draft) return; const result = await setFastTrackPeriod(request.id, new Date(draft.start).toISOString(), new Date(draft.end).toISOString()); if ("success" in result) { setAssignmentMessage("Zeitraum festgelegt."); router.refresh(); } else setAssignmentMessage(result.error === "invalidPeriod" ? "Bitte Beginn und Ende angeben (Ende nach Beginn)." : "Zeitraum konnte nicht gespeichert werden."); })}>Zeitraum festlegen</Button></div>}{request.intakeSubmitted && <div className="mt-2 space-y-1 rounded-md bg-muted/40 p-2 text-sm"><p><strong>E-Mail:</strong> {request.customerEmail || "—"} · <strong>Telefon:</strong> {request.customerPhone || "—"}</p><p><strong>Adresse:</strong> {[request.customerAddress, [request.customerPostalCode, request.customerCity].filter(Boolean).join(" "), request.customerCountry].filter(Boolean).join(", ") || "—"}</p><p><strong>Geburtsdatum:</strong> {request.customerBirthDate || "—"}</p></div>}{/* Elvis (elvis.16): green names the licence only when it came (no "nicht mitgesendet" beside it) */}{request.intakeSubmitted && <p className="mt-1 text-sm text-emerald-600" data-elvis-intake-submitted={request.driverLicenseDeferred || !request.hasDocuments ? "contact" : "contact-license"}>{request.driverLicenseDeferred || !request.hasDocuments ? t("intakeSubmittedWithoutLicense") : t("intakeSubmitted")}</p>}{request.driverLicenseDeferred && <p role="status" className="mt-2 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-700 dark:text-amber-300"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{t("driverLicenseDeferred")}</p>}{request.hasDocuments && <div className="mt-1 flex gap-3 text-sm"><a className="underline" href={`/api/dashboard/fast-track/documents/${encodeURIComponent(request.id)}/front`} target="_blank" rel="noreferrer">{t("licenseFront")}</a><a className="underline" href={`/api/dashboard/fast-track/documents/${encodeURIComponent(request.id)}/back`} target="_blank" rel="noreferrer">{t("licenseBack")}</a></div>}</div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={assignedProductId || "__unassigned__"} onValueChange={(value) => updateAssignment(request.id, value === "__unassigned__" ? "" : value ?? "")}>
            <SelectTrigger className="w-64">
              <SelectValue placeholder="Fahrzeug zuordnen">
                {assignedProduct ? assignedProduct.name + " · " + (assignedProduct.categoryName ?? "Ohne Kategorie") : "Fahrzeug zuordnen"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent><SelectItem value="__unassigned__">Fahrzeugauswahl entfernen</SelectItem>{products.map((product) => {
              const isRequestedCategory = !request.vehicleCategory || product.categoryName === request.vehicleCategory;
              return <SelectItem key={product.id} value={product.id} className={isRequestedCategory
                ? "bg-emerald-500/15 data-[highlighted]:bg-emerald-500/25"
                : "bg-amber-400/15 data-[highlighted]:bg-amber-400/25"}>
                <span className="flex flex-col">
                  <span>{product.name}</span>
                  <span className="text-xs opacity-70">{product.categoryName ?? "Ohne Kategorie"}</span>
                </span>
              </SelectItem>;
            })}</SelectContent>
          </Select>
          <span className="text-muted-foreground basis-full text-xs">
            <span className="text-emerald-600">Grün:</span> angefragte Kategorie · <span className="text-amber-600">Gelb:</span> andere Kategorie (Preisprüfung vor Übernahme)
          </span>
          {isDowngrade && <p className="basis-full text-sm text-emerald-600">Downgrade: Es gilt automatisch der niedrigere Gesamtpreis des ausgewählten Fahrzeugs ({new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" }).format(priceComparison.selectedPrice)}).</p>}
          {isUpgrade && priceComparison && <p className="basis-full text-sm text-amber-600">Upgrade: Gewähltes Fahrzeug {new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" }).format(priceComparison.selectedPrice)} · günstigster Preis der angefragten Kategorie {new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" }).format(priceComparison.requestedCategoryPrice)}.</p>}
          {isUpgrade && (
            <select aria-label="Preisregel für Upgrade" value={selectedUpgradePricing}
              onChange={(event) => setUpgradePricing((current) => ({
                ...current,
                [request.id]: event.target.value as "customer_pays" | "requested_category_price" | "",
              }))}
              className="border-input bg-background h-10 rounded-md border px-3 text-sm">
              <option value="">Preisregel auswählen …</option>
              <option value="customer_pays">Kunde zahlt den Preis des gewählten Fahrzeugs</option>
              <option value="requested_category_price" disabled={!categories.some((category) => category.name === request.vehicleCategory)}>
                Günstigster Preis der angefragten Kategorie
              </option>
            </select>
          )}
          <Button type="button" variant="outline" disabled={!(assignment[request.id] ?? request.productId) || isPending} onClick={() => startTransition(async () => {
            setAssignmentMessage("");
            const chosenProductId = assignment[request.id] ?? request.productId;
            if (!chosenProductId) return;
            const result = await assignFastTrackProduct(request.id, chosenProductId);
            if ("success" in result) { setAssignmentMessage("Fahrzeug zugeordnet; der Zeitraum erscheint jetzt als reserviert."); router.refresh(); }
            else setAssignmentMessage(result.error === "periodRequired" ? "Bitte zuerst den Zeitraum festlegen." : "Fahrzeug konnte nicht zugeordnet werden.");
          })}>Fahrzeug zuordnen</Button>
          {request.hasSubmittedContact && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(contactReviewed[request.id])}
              onChange={(event) => setContactReviewed({ ...contactReviewed, [request.id]: event.target.checked })} />
            Kundendaten geprüft und zur Übernahme bestätigt
          </label>}
          {request.intakeSubmitted && (assignment[request.id] ?? request.productId) && <Button type="button" disabled={isPending || !assignedProductId || !priceComparison || (isUpgrade && !selectedUpgradePricing) || (request.hasSubmittedContact && !contactReviewed[request.id])} onClick={() => startTransition(async () => {
            setAssignmentMessage("");
            const chosenProductId = assignment[request.id] ?? request.productId;
            if (!chosenProductId) return;
            const result = await convertFastTrackRequest(
              request.id,
              chosenProductId,
              isUpgrade ? (selectedUpgradePricing || undefined) as "customer_pays" | "requested_category_price" | undefined : undefined,
              Boolean(contactReviewed[request.id]),
            );
            if ("success" in result) { router.push(`/dashboard/reservations/${result.reservationId}`); router.refresh(); }
            else {
              const errorMessage = result.error === "upgradePricingRequired"
                ? "Bitte legen Sie bei einem Upgrade zuerst die Preisregel fest."
                : result.error === "categoryPriceUnavailable"
                  ? "Für die angefragte Kategorie gibt es keinen Preis als Vergleich."
                  : result.error === "invalidPricingRule"
                    ? "Die gewählte Preisregel ist ungültig."
                    : result.error === "contactReviewRequired" ? "Bitte prüfen Sie die Kundendaten und bestätigen Sie die Übernahme."
                    : result.error === "periodRequired" ? "Bitte zuerst den Zeitraum festlegen." : result.error;
              setAssignmentMessage("Reservierung konnte nicht erstellt werden: " + errorMessage);
            }
          })}>Als Reservierung übernehmen</Button>}
          {!request.intakeSubmitted && <Button type="button" variant="outline" onClick={() => {
            // Der Link kommt vom Server: Versprechen sofort an copyText (Safari-Geste).
            const issued = issueCustomerIntakeLink(request.id);
            const copied = copyText(issued.then((result) => { if (!result.success) throw new Error("intake link unavailable"); return result.intakeUrl; }));
            void (async () => {
              try {
                const result = await issued;
                if (!result.success) { setMessage("Der Link konnte nicht erstellt werden."); return; }
                setIntakeLink(result.intakeUrl);
                setMessage((await copied) ? t("intakeLinkCopied") : "Link erstellt. Kopieren nicht möglich – bitte den Link oben manuell kopieren.");
              } catch { setMessage("Der Link konnte nicht erstellt werden."); }
            })();
          }}>{t("createIntakeLink")}</Button>}
          <Button type="button" variant="outline" onClick={async () => { const result = await removeFastTrackHold(request.id); if (result.success) window.location.reload(); }}>{t("remove")}</Button>
        </div>
      </div>;
      })}
    </CardContent></Card>}
  </div>;
}
