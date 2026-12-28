"use client";

import { useState, useTransition } from "react";

import { createStammkundenmieteExtension, submitStammkundenmieteReturn } from "./actions";

import { CustomerReturnForm, type CustomerReturnFormSection } from "@/components/storefront/customer-return-form";
import {
  EXCAVATOR_PHOTO_LABELS,
  REQUIRED_INSPECTION_PHOTO_LABELS,
} from "@/lib/reservations/inspection-evidence";

export function StammkundenmieteActivePanel({ token, storeSlug, metered, accessory, endDate, existingExtensionLink }: { token: string; storeSlug: string; metered: boolean; accessory: boolean; endDate: string; existingExtensionLink: string | null }) {
  // Elvis (elvis.19): das Rueckgabeprotokoll steht in components/storefront/customer-return-form.tsx,
  // dasselbe Formular nutzt die Rueckgabe per Link. Hier ein Abschnitt ohne Ueberschrift.
  const section: CustomerReturnFormSection = {
    key: "selbstmiete",
    kind: accessory ? "accessory" : metered ? "metered" : "vehicle",
    photoLabels: accessory ? [] : metered ? EXCAVATOR_PHOTO_LABELS : REQUIRED_INSPECTION_PHOTO_LABELS,
    allowsAdditionalPhotos: metered || accessory,
  };
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const [extensionLink, setExtensionLink] = useState(existingExtensionLink ?? "");

  const minimumEndDate = (() => { const date = new Date(endDate); date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); return date.toISOString().slice(0,16); })();

  const extend=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();const end=new FormData(e.currentTarget).get("newEnd");startTransition(async()=>{const result=await createStammkundenmieteExtension(storeSlug,token,new Date(String(end??"")).toISOString());if(!result.success){setMessage(result.error??"Die Verlängerung konnte nicht erstellt werden.");return}setExtensionLink(result.url);setMessage("Verlängerungslink erstellt. Öffnen Sie ihn, um die neue Mietdauer und die Bedingungen zu bestätigen.")})};

  return <div className="space-y-6"><section className="rounded-xl border p-5"><h2 className="text-lg font-semibold">Mietverlängerung</h2><p className="my-2 text-sm text-muted-foreground">Die Verlängerung beginnt nach Ablauf der aktuellen Mietzeit am {new Date(endDate).toLocaleString("de-CH")} und wird als eigener Mietzeitraum abgerechnet.</p>{!extensionLink && <form onSubmit={extend} className="flex flex-wrap items-end gap-3"><label className="space-y-1 text-sm">Neues Mietende<input name="newEnd" type="datetime-local" required min={minimumEndDate} className="bg-background border-input h-11 rounded-md border px-3"/></label><button disabled={pending} className="rounded-md border px-4 py-2">Verlängerungslink erstellen</button></form>}{extensionLink&&<a className="mt-3 block break-all underline" href={extensionLink}>{extensionLink}</a>}</section>
  <CustomerReturnForm
    sections={[section]}
    requiresOdometer={!metered && !accessory}
    onSubmit={async (payload) => {
      const sent = payload.sections[0];
      const result = await submitStammkundenmieteReturn(storeSlug, token, {
        odometerKm: payload.odometerKm,
        operatingHours: sent?.operatingHours,
        returnAddress: payload.returnAddress,
        returnLatitude: payload.returnLatitude,
        returnLongitude: payload.returnLongitude,
        signature: payload.signature,
        damage: payload.damage,
        damageDescription: payload.damageDescription,
        photos: sent?.photos ?? [],
      });
      if (!result.success) return { error: result.error ?? "Rückgabe nicht gespeichert." };
      return { message: metered || accessory ? "Rückgabe abgeschlossen." : `Rückgabe abgeschlossen. Mehrkilometer: ${result.excessKm} km · CHF ${result.mileageAmount.toFixed(2)}.${result.lateDays>0?` Verspätung: ${result.lateDays===1?"1 Tag":`${result.lateDays} Tage`} · CHF ${result.lateAmount.toFixed(2)}.`:""}` };
    }}
    onSuccess={() => window.location.reload()}
  />
  {message&&<p role="status" className="rounded-lg bg-muted p-3 text-sm">{message}</p>}</div>;
}
