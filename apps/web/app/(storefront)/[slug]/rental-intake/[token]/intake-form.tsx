"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Card, CardContent } from "@louez/ui";


import { PhotoGuideInput } from "@/components/ui/photo-guide";
import { isOpenFastTrackPeriod, OPEN_PERIOD_LABEL, OPEN_VEHICLE_LABEL } from "@/lib/fast-track/period";

interface CustomerIntakeInitial {
  requestId: string;
  vehicleCategory: string | null;
  startDate: Date;
  endDate: Date;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  birthDate: string | null;
}

export function CustomerRentalIntakeForm({
  storeSlug,
  token,
  initial,
  vehicleCategories,
}: {
  storeSlug: string;
  token: string;
  initial: CustomerIntakeInitial;
  /** Elvis (elvis.9): die Kategorien des Ladens (getIntakeVehicleCategories), nicht mehr eine feste Liste. */
  vehicleCategories: string[];
}) {
  const t = useTranslations("storefront.account");
  const categories = [...vehicleCategories];
  if (initial.vehicleCategory && !categories.includes(initial.vehicleCategory)) {
    categories.unshift(initial.vehicleCategory);
  }
  // Elvis (elvis.9): ohne Kategorie bzw. Zeitraum «nach Absprache» -- kein Pflichtfeld, das der
  // Kunde nicht beantworten kann.
  const openVehicle = !initial.vehicleCategory;
  const openPeriod = isOpenFastTrackPeriod(initial.startDate, initial.endDate);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [licenseDeferred, setLicenseDeferred] = useState(false);
  const [licenseWasDeferred, setLicenseWasDeferred] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch(
        `/api/storefront/${encodeURIComponent(storeSlug)}/rental-intake/${encodeURIComponent(token)}`,
        { method: "POST", body: new FormData(event.currentTarget) },
      );
      const result = (await response.json()) as { ok?: boolean; error?: string; licenseDeferred?: boolean };
      if (!response.ok || !result.ok) {
        setError(result.error === "licenseRequired" ? t("licenseRequired") : result.error === "invalidLicense" ? t("invalidLicense") : t("intakeError"));
        return;
      }
      setLicenseWasDeferred(Boolean(result.licenseDeferred));
      setDone(true);
    } catch {
      setError(t("intakeError"));
    } finally {
      setPending(false);
    }
  };

  if (done) {
    return <Card><CardContent className="p-6"><p role="status" className="text-sm">{licenseWasDeferred ? t("intakeSavedDeferred") : t("intakeSaved")}</p></CardContent></Card>;
  }

  return (
    <Card>
      <CardContent className="p-5 sm:p-7">
        <form onSubmit={submit} className="space-y-5">
          <input type="hidden" name="storeSlug" value={storeSlug} />
          <div className="grid gap-4 sm:grid-cols-2">
            {openVehicle ? (
              <div className="space-y-2 text-sm" data-elvis-open-vehicle><span className="font-medium">Fahrzeug</span><p>{OPEN_VEHICLE_LABEL}</p></div>
            ) : (
              <label className="space-y-2 text-sm font-medium"><span>Fahrzeugkategorie</span><select name="vehicleCategory" required defaultValue={initial.vehicleCategory ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3">{categories.map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
            )}
            <div className="space-y-2 text-sm"><span className="font-medium">Mietzeitraum</span>{openPeriod ? <p data-elvis-open-period>{OPEN_PERIOD_LABEL}</p> : <p>{new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(initial.startDate))} – {new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(initial.endDate))}</p>}</div>
            <label className="space-y-2 text-sm font-medium">
              <span>{t("intakeFirstName")}</span>
              <input name="firstName" required maxLength={255} defaultValue={initial.firstName ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3" />
            </label>
            <label className="space-y-2 text-sm font-medium">
              <span>{t("intakeLastName")}</span>
              <input name="lastName" required maxLength={255} defaultValue={initial.lastName ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3" />
            </label>
          </div>
          <label className="block space-y-2 text-sm font-medium">
            <span>{t("emailAddress")}</span>
            <input name="email" type="email" required maxLength={320} defaultValue={initial.email ?? ""} autoComplete="email" className="bg-background border-input h-11 w-full rounded-md border px-3" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm font-medium">
              <span>{t("birthDate")}</span>
              <input name="birthDate" type="date" required defaultValue={initial.birthDate ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3" />
            </label>
            <label className="space-y-2 text-sm font-medium">
              <span>{t("intakePhone")}</span>
              <input name="phone" type="tel" required maxLength={50} defaultValue={initial.phone ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3" />
            </label>
          </div>
          <label className="block space-y-2 text-sm font-medium">
            <span>{t("intakeAddress")}</span>
            <input name="address" required maxLength={2000} defaultValue={initial.address ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm font-medium">
              <span>{t("intakePostalCode")}</span>
              <input name="postalCode" required maxLength={20} defaultValue={initial.postalCode ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3" />
            </label>
            <label className="space-y-2 text-sm font-medium">
              <span>{t("intakeCity")}</span>
              <input name="city" required maxLength={255} defaultValue={initial.city ?? ""} className="bg-background border-input h-11 w-full rounded-md border px-3" />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <PhotoGuideInput view="licenseFront" accept="image/jpeg,image/png,image/webp" name="licenseFront" label={t("licenseFront")} required={!licenseDeferred} />
            <PhotoGuideInput view="licenseBack" accept="image/jpeg,image/png,image/webp" name="licenseBack" label={t("licenseBack")} required={!licenseDeferred} />
          </div>
          <p className="rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">{t("licenseRetentionNotice")}</p>
          <label className="flex items-start gap-3 text-sm"><input name="licenseDeferred" type="checkbox" value="yes" checked={licenseDeferred} onChange={(event) => setLicenseDeferred(event.target.checked)} className="mt-1 size-4" /><span>{t("licenseDeferredNotice")}</span></label>
          <label className="flex items-start gap-3 text-sm">
            <input name="licenseConfirmation" type="checkbox" required value="yes" className="mt-1 size-4" />
            <span>{t("licenseConfirmation")}</span>
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={pending} className="w-full">{pending ? t("intakeSubmitting") : t("submitIntake")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
