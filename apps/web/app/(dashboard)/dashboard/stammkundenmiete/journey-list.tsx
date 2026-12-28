"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardContent,
} from "@louez/ui";

import { copyText } from "@/lib/util.clipboard";

import { deleteStammkundenmieteLink, recoverStammkundenmieteLink, sendStammkundenmieteLink, updateStammkundenmieteLink } from "./actions";
import { SELF_SERVICE_PICKUP_ADDRESS_MAX } from "@/lib/reservations/self-service-pickup";
import { CustomerLinkField } from "./customer-link-field";

type Journey = {
  id: string;
  status: string;
  createdAt: string;
  startDate: string | null;
  endDate: string | null;
  productId: string;
  regularRentalPrice: string | null;
  agreedRentalPrice: string | null;
  customPrice: boolean;
  dailyMileageAllowanceKm: number | null;
  /** Abholort vom Personal (freiwillig). */
  pickupAddress: string | null;
  /** Wartet noch auf den Kunden (keine Unterschrift, keine Buchung). */
  deletable: boolean;
  customerFirstName: string;
  customerLastName: string;
  customerEmail: string;
  productName: string;
};

const statusLabels: Record<string, string> = {
  awaiting_customer: "Wartet auf Kunde",
  processing: "Wird verarbeitet",
  awaiting_pickup: "Abholung eingereicht",
  active: "Aktiv - Rückgabe ausstehend",
  extension_processing: "Verlängerung vorbereitet",
  returned: "Rückgabe wird verarbeitet",
  completed: "Abgeschlossen",
  cancelled: "Abgebrochen",
};

const formatDate = (value: string | null) => value
  ? new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
  : "offen";

const toDateTimeInput = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};

export function StammkundenmieteJourneyList({ journeys }: { journeys: Journey[] }) {
  const [pending, startTransition] = useTransition();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<{ id: string; startDate: string; endDate: string; agreedPrice: string; pickupAddress: string } | null>(null);
  // Geholte Links bleiben sichtbar (Feld mit Kopieren/Teilen); ein zweiter
  // Klick holt nichts neu. Der Server erzeugt ohnehin keinen neuen Link, wenn
  // einer lesbar gespeichert ist (resolveCustomerLink).
  const [links, setLinks] = useState<Record<string, { url: string; copy: "copied" | "failed"; attempt: number }>>({});
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Journey | null>(null);
  const router = useRouter();

  const deleteLink = () => {
    if (!toDelete) return;
    const journey = toDelete;
    setActiveId(journey.id);
    setMessage("");
    startTransition(async () => {
      const result = await deleteStammkundenmieteLink(journey.id);
      setToDelete(null);
      if (!result.success) {
        setMessage(result.error === "alreadyStarted"
          ? "Der Kunde hat die Anmietung bereits begonnen. Der Kundenlink kann nicht mehr gelöscht werden."
          : "Der Kundenlink konnte nicht gelöscht werden.");
        router.refresh();
        return;
      }
      if (editing?.id === journey.id) setEditing(null);
      setMessage(`Kundenlink für ${journey.customerFirstName} ${journey.customerLastName} gelöscht. Der alte Link zeigt nur noch einen Hinweis.`);
      router.refresh();
    });
  };

  // Safari (iPhone/iPad) nimmt die Zwischenablage nur mitten im Tippen an.
  // Frueher wurde erst auf den Server gewartet und danach kopiert -- das
  // scheiterte still. Jetzt geht das noch offene Versprechen sofort an
  // copyText (ClipboardItem), und das Ergebnis ist immer sichtbar.
  const copyLink = (id: string) => {
    if (copyingId) return;
    setActiveId(id);
    setMessage("");
    const known = links[id]?.url;
    if (known) {
      void copyText(known).then((copied) => {
        setLinks((previous) => ({ ...previous, [id]: { url: known, copy: copied ? "copied" : "failed", attempt: (previous[id]?.attempt ?? 0) + 1 } }));
      });
      return;
    }
    setCopyingId(id);
    const urlPromise = recoverStammkundenmieteLink(id).then((result) => {
      if (!result.success) throw new Error("customer link unavailable");
      return result.url;
    });
    const copied = copyText(urlPromise);
    void (async () => {
      try {
        const url = await urlPromise;
        const ok = await copied;
        setLinks((previous) => ({ ...previous, [id]: { url, copy: ok ? "copied" : "failed", attempt: 1 } }));
      } catch {
        setMessage("Der Kundenlink konnte nicht bereitgestellt werden.");
      } finally {
        setCopyingId(null);
      }
    })();
  };

  const sendLink = (id: string) => {
    setActiveId(id);
    setMessage("");
    startTransition(async () => {
      const result = await sendStammkundenmieteLink(id);
      setMessage(result.success ? "Der Kundenlink wurde per E-Mail gesendet." : "Die E-Mail konnte nicht gesendet werden.");
    });
  };

  const saveChanges = () => {
    if (!editing) return;
    setActiveId(editing.id);
    setMessage("");
    startTransition(async () => {
      const result = await updateStammkundenmieteLink({
        journeyId: editing.id,
        startDate: new Date(editing.startDate).toISOString(),
        endDate: new Date(editing.endDate).toISOString(),
        agreedPrice: editing.agreedPrice === "" ? undefined : Number(editing.agreedPrice),
        pickupAddress: editing.pickupAddress.trim() || null,
      });
      if (!result.success) {
        setMessage(result.error === "unavailable"
          ? "Das Fahrzeug ist im geänderten Zeitraum nicht verfügbar."
          : result.error === "alreadyStarted"
            ? "Die Anmietung wurde bereits vom Kunden begonnen und kann nicht mehr geändert werden."
            : "Die Änderungen konnten nicht gespeichert werden.");
        return;
      }
      setEditing(null);
      setMessage(result.pickupGeocode === "failed"
        ? "Mietzeitraum, Preis und Abholort wurden aktualisiert. Der Abholort konnte nicht auf der Karte gefunden werden und erscheint deshalb nicht bei den Fahrzeugstandorten."
        : "Mietzeitraum, Preis und Abholort wurden aktualisiert.");
      router.refresh();
    });
  };

  if (journeys.length === 0) return null;

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div><h2 className="text-lg font-semibold">Bestehende Kundenlinks</h2><p className="text-sm text-muted-foreground">Links für Abholung und Rückgabe erneut kopieren oder an den Kunden senden.</p></div>
        <div className="space-y-3">
          {journeys.map((journey) => (
            <div key={journey.id} className="space-y-3 rounded-lg border p-4">
              <div className="space-y-3 sm:flex sm:items-center sm:justify-between sm:space-y-0">
              <div className="min-w-0">
                <p className="font-medium">{journey.customerFirstName} {journey.customerLastName} · {journey.productName}</p>
                <p className="text-sm text-muted-foreground">{journey.customerEmail}</p>
                <p className="text-sm text-muted-foreground">{formatDate(journey.startDate)} - {formatDate(journey.endDate)} · {statusLabels[journey.status] ?? journey.status}</p>
                <p className="text-sm text-muted-foreground">Inklusive Kilometer: {journey.dailyMileageAllowanceKm === null ? "Vorgabe des Fahrzeugs" : journey.dailyMileageAllowanceKm === 0 ? "unbegrenzt" : `${journey.dailyMileageAllowanceKm} km pro Miettag`}</p>
                {journey.pickupAddress && <p className="text-sm text-muted-foreground">Abholort: {journey.pickupAddress}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {journey.status === "awaiting_customer" && <Button type="button" variant="outline" onClick={() => setEditing({ id: journey.id, startDate: toDateTimeInput(journey.startDate), endDate: toDateTimeInput(journey.endDate), agreedPrice: journey.agreedRentalPrice ?? journey.regularRentalPrice ?? "", pickupAddress: journey.pickupAddress ?? "" })}>Bearbeiten</Button>}
                <Button type="button" variant="outline" disabled={copyingId !== null || (pending && activeId === journey.id)} onClick={() => copyLink(journey.id)}>{copyingId === journey.id ? "Link wird geholt …" : "Link kopieren"}</Button>
                <Button type="button" disabled={pending && activeId === journey.id} onClick={() => sendLink(journey.id)}>Per E-Mail senden</Button>
                {journey.deletable && <Button type="button" variant="destructive" disabled={pending && activeId === journey.id} onClick={() => setToDelete(journey)}>Löschen</Button>}
              </div>
              </div>
              {links[journey.id] && <CustomerLinkField id={`customer-rental-link-${journey.id}`} url={links[journey.id].url}
                autoCopyState={links[journey.id].copy} autoCopyAttempt={links[journey.id].attempt} title={`Kundenlink für ${journey.customerFirstName} ${journey.customerLastName}`} />}
              {editing?.id === journey.id && <div className="grid gap-3 border-t pt-4 sm:grid-cols-3">
                <label className="space-y-1 text-sm"><span>Mietbeginn</span><input type="datetime-local" required value={editing.startDate} onChange={(event) => setEditing({ ...editing, startDate: event.target.value })} className="bg-background border-input h-11 w-full rounded-md border px-3"/></label>
                <label className="space-y-1 text-sm"><span>Mietende</span><input type="datetime-local" required value={editing.endDate} onChange={(event) => setEditing({ ...editing, endDate: event.target.value })} className="bg-background border-input h-11 w-full rounded-md border px-3"/></label>
                <label className="space-y-1 text-sm"><span>Vereinbarter Gesamtpreis (CHF)</span><input type="number" min="0" step="0.01" required value={editing.agreedPrice} onChange={(event) => setEditing({ ...editing, agreedPrice: event.target.value })} className="bg-background border-input h-11 w-full rounded-md border px-3"/></label>
                <label className="space-y-1 text-sm sm:col-span-3"><span>Abholort (freiwillig)</span><input type="text" maxLength={SELF_SERVICE_PICKUP_ADDRESS_MAX} value={editing.pickupAddress} onChange={(event) => setEditing({ ...editing, pickupAddress: event.target.value })} placeholder="Strasse, Hausnummer, PLZ und Ort" className="bg-background border-input h-11 w-full rounded-md border px-3"/></label>
                <div className="text-sm text-muted-foreground sm:col-span-2">Bisheriger regulärer Preis: {journey.regularRentalPrice == null ? "nicht berechnet" : `CHF ${Number(journey.regularRentalPrice).toFixed(2)}`}. Die Verfügbarkeit und der reguläre Preis werden beim Speichern neu berechnet.</div>
                <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setEditing(null)}>Abbrechen</Button><Button type="button" disabled={pending || !editing.startDate || !editing.endDate || editing.agreedPrice === ""} onClick={saveChanges}>Änderungen speichern</Button></div>
              </div>}
            </div>
          ))}
        </div>
        {message && <p role="status" className="text-sm">{message}</p>}
        <AlertDialog open={toDelete !== null} onOpenChange={(open) => { if (!open && !pending) setToDelete(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Kundenlink löschen?</AlertDialogTitle>
              <AlertDialogDescription>
                {toDelete ? `Der Kundenlink für ${toDelete.customerFirstName} ${toDelete.customerLastName} · ${toDelete.productName} wird endgültig gelöscht. Wer den alten Link öffnet, sieht nur noch einen Hinweis. Das lässt sich nicht rückgängig machen.` : ""}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button type="button" variant="outline" disabled={pending} />}>Abbrechen</AlertDialogClose>
              <Button type="button" variant="destructive" disabled={pending} onClick={deleteLink}>{pending ? "Wird gelöscht …" : "Endgültig löschen"}</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
