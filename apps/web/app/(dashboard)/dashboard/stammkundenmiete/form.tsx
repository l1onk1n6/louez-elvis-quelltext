"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, ExternalLink } from "lucide-react";
import Link from "next/link";

import {
  Button,
  Card,
  CardContent,
  Checkbox,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Drawer,
  DrawerHeader,
  DrawerPopup,
  DrawerTitle,
  DrawerTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@louez/ui";
import { useIsMobile } from "@louez/ui/hooks/use-mobile";
import { calculateDuration, cn } from "@louez/utils";

import { CustomerCombobox } from "@/components/dashboard/customer-combobox";
import { CustomerLinkField } from "./customer-link-field";
import { CustomerCreateDialog } from "@/components/dashboard/customer-create-dialog";
import { parseCustomerQuery } from "@/components/dashboard/util.customer-query";
import type { DashboardCustomer } from "@/components/dashboard/customer.types";
import { ReservationDatePickerControl } from "@/components/form/form-reservation-date-picker";
import { SELF_SERVICE_PICKUP_ADDRESS_MAX } from "@/lib/reservations/self-service-pickup";
import { useMyLocation } from "@/hooks/use-my-location";

import {
  checkStammkundenmieteFleetAvailability,
  createStammkundenmieteLink,
  getStammkundenmieteConflicts,
  previewStammkundenmieteMileage,
  previewStammkundenmietePrice,
} from "./actions";

/** Vorbelegung des Feldes, wenn die Vorgabe "unbegrenzt" ist und das Haekchen weggenommen wird. */
const KM_FELD_RUECKFALL = 100;
const KM_HOECHSTENS = 10_000;

type Product = { id: string; name: string };
type Props = { customers: DashboardCustomer[]; products: Product[]; timezone: string; storeId: string };

const availableText = "text-emerald-700 dark:text-emerald-400";
const unavailableText = "text-red-700 dark:text-red-400";

function VehiclePicker({
  products,
  selected,
  onSelect,
  availability,
}: {
  products: Product[];
  selected?: Product;
  onSelect: (id: string) => void;
  availability: Map<string, boolean>;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || isMobile) return;
    const frame = requestAnimationFrame(() => searchInput.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, isMobile]);
  const words = search.trim().toLocaleLowerCase("de-CH").split(/\s+/);
  const matches = products.filter((product) =>
    words.every((word) => product.name.toLocaleLowerCase("de-CH").includes(word)),
  );

  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) setSearch("");
  }

  const trigger = (
    <Button
      type="button"
      variant="outline"
      aria-label="Fahrzeug auswählen"
      className="min-h-11 w-full min-w-0 justify-between"
    />
  );
  const label = (
    <>
      <span className="truncate">{selected?.name ?? "Fahrzeug auswählen"}</span>
      <ChevronsUpDown className="size-4 shrink-0 opacity-60" aria-hidden="true" />
    </>
  );
  const command = (
    <Command open items={matches} filter={null}>
      <CommandInput
        ref={searchInput}
        autoFocus={false}
        aria-label="Fahrzeug suchen"
        placeholder="Name oder Kennzeichen suchen"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <CommandEmpty>Keine Fahrzeuge gefunden.</CommandEmpty>
      <CommandList className={isMobile ? "max-h-[50vh]" : "max-h-80"}>
        <CommandGroup>
          {matches.map((product) => {
            const available = availability.get(product.id);
            return (
              <CommandItem key={product.id} value={product.id} onClick={() => {
                onSelect(product.id);
                changeOpen(false);
              }}>
                <span className="min-w-0 flex-1 whitespace-normal">{product.name}</span>
                {available !== undefined && (
                  <span className={cn("shrink-0 text-xs font-medium", available ? availableText : unavailableText)}>
                    {available ? "Verfügbar" : "Nicht verfügbar"}
                  </span>
                )}
                {selected?.id === product.id && <Check className="size-4 shrink-0" aria-label="Ausgewählt" />}
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </Command>
  );

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={changeOpen} position="bottom">
        <DrawerTrigger render={trigger}>{label}</DrawerTrigger>
        <DrawerPopup showCloseButton>
          <DrawerHeader className="pb-2"><DrawerTitle>Fahrzeug auswählen</DrawerTitle></DrawerHeader>
          <div className="flex min-h-0 touch-auto flex-col px-2 pb-4">{command}</div>
        </DrawerPopup>
      </Drawer>
    );
  }
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger render={trigger}>{label}</PopoverTrigger>
      <PopoverContent align="start" className="w-(--anchor-width) min-w-64 max-w-(--available-width) p-0 *:p-0">
        {command}
      </PopoverContent>
    </Popover>
  );
}

export function StammkundenmieteForm({ customers, products, timezone, storeId }: Props) {
  const [customerId, setCustomerId] = useState("");
  const [productId, setProductId] = useState("");
  const [startDate, setStartDate] = useState<Date>();
  const [endDate, setEndDate] = useState<Date>();
  const [priceOverride, setPriceOverride] = useState<string | null>(null);
  // Inklusive Kilometer pro Miettag: null = Vorschlag aus der Fahrzeugvorgabe.
  const [kmOverride, setKmOverride] = useState<string | null>(null);
  const [unlimitedOverride, setUnlimitedOverride] = useState<boolean | null>(null);
  const resetKm = () => { setKmOverride(null); setUnlimitedOverride(null); };
  // Abholort (freiwillig): nur das Personal traegt ihn ein, der Kunde sieht ihn nur.
  const [pickupAddress, setPickupAddress] = useState("");
  const pickupAddressValue = pickupAddress.trim();
  // Elvis (GPS-Abholort): Standort vom Handy; jede Aenderung am Text verwirft ihn
  // (dann wandelt der Server die Adresse ueber geo.admin.ch um).
  const [pickupLocation, setPickupLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const { isLocating, permission: locationPermission, locate } = useMyLocation();
  const [pickupHint, setPickupHint] = useState("");
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  // Derselbe Auftrag zweimal = zwei Kundenlinks fuer dieselbe Miete. Nach dem
  // Erstellen bleibt der Knopf gesperrt, bis Kunde, Fahrzeug, Zeitraum oder
  // Preis geaendert werden (20.12.2026: 15 Links fuer denselben Kunden).
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  const invalidPeriod = Boolean(startDate) !== Boolean(endDate) ||
    Boolean(startDate && endDate && endDate <= startDate);
  const period = {
    startDate: startDate?.toISOString() ?? "",
    endDate: endDate?.toISOString() ?? "",
  };
  const hasPeriod = Boolean(startDate && endDate) && !invalidPeriod;
  const fleet = useQuery({
    queryKey: ["stammkundenmiete", storeId, "availability", period],
    enabled: hasPeriod,
    retry: false,
    queryFn: async () => {
      const result = await checkStammkundenmieteFleetAvailability(period);
      if (!result.success) throw new Error(result.error);
      return result.vehicles;
    },
  });
  const vehicle = fleet.data?.find((item) => item.productId === productId);
  const availability = new Map(fleet.data?.map((item) => [item.productId, item.available] as const));
  const conflicts = useQuery({
    queryKey: ["stammkundenmiete", storeId, "conflicts", period, productId],
    enabled: hasPeriod && vehicle?.available === false,
    retry: false,
    queryFn: async () => {
      const result = await getStammkundenmieteConflicts({ ...period, productId });
      if (!result.success) throw new Error(result.error);
      return result.conflicts;
    },
  });
  const price = useQuery({
    queryKey: ["stammkundenmiete", storeId, "price", period, productId],
    enabled: hasPeriod && vehicle?.available === true,
    retry: false,
    queryFn: async () => {
      const result = await previewStammkundenmietePrice({ ...period, productId });
      if (!result.success) throw new Error(result.error);
      return result.price;
    },
  });
  const regularPrice = hasPeriod && vehicle?.available ? price.data : undefined;
  const mileage = useQuery({
    queryKey: ["stammkundenmiete", storeId, "mileage", period, productId],
    enabled: Boolean(productId) && !invalidPeriod,
    retry: false,
    queryFn: async () => {
      const result = await previewStammkundenmieteMileage({
        productId,
        startDate: hasPeriod ? period.startDate : undefined,
        endDate: hasPeriod ? period.endDate : undefined,
      });
      if (!("success" in result)) throw new Error(result.error);
      return { dailyMileageAllowanceKm: result.dailyMileageAllowanceKm, mileageRatePerKm: result.mileageRatePerKm };
    },
  });
  const kmDefault = mileage.data?.dailyMileageAllowanceKm;
  const kmUnlimited = unlimitedOverride ?? kmDefault === 0;
  const kmValue = kmOverride ?? (kmDefault ? String(kmDefault) : String(KM_FELD_RUECKFALL));
  const kmNumber = Number(kmValue);
  const kmInvalid = !kmUnlimited && (!Number.isInteger(kmNumber) || kmNumber < 1 || kmNumber > KM_HOECHSTENS);
  const kmTouched = kmOverride !== null || unlimitedOverride !== null;
  // Gesendet wird nur, was feststeht: der geladene Vorschlag oder die eigene Eingabe.
  const dailyMileageAllowanceKm = productId && (kmDefault !== undefined || kmTouched) && !kmInvalid
    ? (kmUnlimited ? 0 : kmNumber)
    : undefined;
  const rentalDays = hasPeriod && startDate && endDate ? calculateDuration(startDate, endDate, "day", timezone) : null;
  const kmRate = mileage.data ? Number(mileage.data.mileageRatePerKm) : 0;
  const kmSummary = !productId || dailyMileageAllowanceKm === undefined
    ? null
    : dailyMileageAllowanceKm === 0
      ? "Unbegrenzt"
      : `${dailyMileageAllowanceKm} km pro Miettag${rentalDays ? ` · ${dailyMileageAllowanceKm * rentalDays} km für ${rentalDays} ${rentalDays === 1 ? "Miettag" : "Miettage"}` : ""}`;
  const agreedPrice = priceOverride ?? regularPrice?.toFixed(2) ?? "";
  const selectedCustomer = customers.find((customer) => customer.id === customerId);
  const selectedProduct = products.find((product) => product.id === productId);
  const time = new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short", timeZone: timezone });
  const requestKey = JSON.stringify([customerId, productId, period.startDate, period.endDate, hasPeriod ? agreedPrice : "", dailyMileageAllowanceKm ?? null, pickupAddressValue, pickupLocation]);
  const alreadyCreated = createdKey === requestKey;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerId || !productId || invalidPeriod || kmInvalid || mileage.isFetching ||
        (hasPeriod && (fleet.isFetching || fleet.isError || !vehicle?.available || regularPrice === undefined))) return;
    if (pending || alreadyCreated) return;
    const submittedKey = requestKey;
    setMessage("");
    setUrl("");
    setPickupHint("");
    startTransition(async () => {
      try {
        const result = await createStammkundenmieteLink({
          customerId,
          productId,
          agreedPrice: hasPeriod && agreedPrice !== "" ? Number(agreedPrice) : undefined,
          startDate: startDate?.toISOString(),
          endDate: endDate?.toISOString(),
          dailyMileageAllowanceKm,
          pickupAddress: pickupAddressValue || null,
          pickupLocation: pickupAddressValue ? pickupLocation : null,
        });
        if (!result.success) {
          if (result.error === "unavailable") {
            setMessage("Das Fahrzeug ist inzwischen nicht mehr verfügbar.");
            await fleet.refetch();
            return;
          }
          setMessage("Der Link konnte nicht erstellt werden. Bitte prüfen Sie Kunde, Fahrzeug und Zeitraum.");
          return;
        }
        setUrl(result.url);
        setCreatedKey(submittedKey);
        if (result.pickupGeocode === "failed") {
          setPickupHint("Der Abholort wurde gespeichert, konnte aber nicht auf der Karte gefunden werden. Er erscheint deshalb nicht bei den Fahrzeugstandorten.");
        }
        setMessage("Personalisierter Link erstellt. Senden Sie ihn direkt an den Kunden.");
      } catch {
        setMessage("Der Link konnte nicht erstellt werden. Bitte versuchen Sie es erneut.");
      }
    });
  }


  // Neue Kunden direkt hier anlegen: bis zum 12.12.2026 musste man dafuer
  // die Seite verlassen. Die Auswahl kann es laengst -- sie braucht nur einen
  // Empfaenger fuer den Wunsch.
  const [anlegen, setAnlegen] = useState({ offen: false, suche: "" });
  const [eigeneKunden, setEigeneKunden] = useState<DashboardCustomer[]>([]);
  const alleKunden = [...eigeneKunden, ...customers];
  return (
    <form onSubmit={submit} className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-6">
        <Card>
          <CardContent className="space-y-3 p-5">
            <h2 className="text-xl font-semibold">Kunde</h2>
            <CustomerCombobox
              customers={alleKunden}
              value={customerId}
              onValueChange={setCustomerId}
              onCreateRequest={(suche) => setAnlegen({ offen: true, suche })}
            />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 p-5">
            <div>
              <h2 className="text-xl font-semibold">Zeitraum</h2>
              <p className="text-sm text-muted-foreground">Ein vorgegebener Zeitraum kann vom Kunden nicht geändert werden.</p>
            </div>
            <ReservationDatePickerControl
              id="stammkundenmiete-period"
              label="Mietbeginn und Mietende"
              description="Beginn, Ende und beide Uhrzeiten werden in einer gemeinsamen Auswahl festgelegt."
              placeholder="Mietzeitraum auswählen"
              value={startDate}
              onChange={(value) => { setStartDate(value); setPriceOverride(null); resetKm(); }}
              range={{ role: "start", otherValue: endDate, onOtherChange: (value) => { setEndDate(value); setPriceOverride(null); resetKm(); } }}
              timezone={timezone}
              defaultTime="09:00"
              timeStep={30}
            />
            {startDate && endDate && (
              <p className="rounded-md bg-muted px-3 py-2 text-sm font-medium">
                {time.format(startDate)} – {time.format(endDate)}
              </p>
            )}
            {invalidPeriod && <p className={cn("text-sm", unavailableText)}>Bitte wählen Sie einen gültigen Mietbeginn und ein gültiges Mietende.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 p-5">
            <div>
              <h2 className="text-xl font-semibold">Fahrzeug</h2>
              <p className="text-sm text-muted-foreground">Die Verfügbarkeit wird für den gewählten Mietzeitraum geprüft.</p>
            </div>
            <VehiclePicker products={products} selected={selectedProduct} onSelect={(id) => {
              setProductId(id);
              setPriceOverride(null);
              resetKm();
            }} availability={availability} />

            {hasPeriod && (
              <div aria-live="polite">
                {fleet.isFetching && <p className="text-sm text-muted-foreground">Verfügbarkeit wird geprüft …</p>}
                {fleet.isError && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>Verfügbarkeit konnte nicht geprüft werden.</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => void fleet.refetch()}>Erneut prüfen</Button>
                  </div>
                )}
                {!fleet.isFetching && !fleet.isError && vehicle?.available && (
                  <p className={cn("rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm font-medium", availableText)}>
                    {vehicle.availableQuantity === null ? "Fahrzeug verfügbar" : `Fahrzeug verfügbar · ${vehicle.availableQuantity} verfügbar`}
                  </p>
                )}
                {!fleet.isFetching && !fleet.isError && vehicle?.available === false && (
                  <section className="space-y-2 rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm">
                    <h3 className={cn("font-semibold", unavailableText)}>Fahrzeug in diesem Zeitraum nicht verfügbar</h3>
                    {conflicts.isPending && <p>Überschneidungen werden geladen …</p>}
                    {conflicts.isError && <p>Überschneidungen konnten nicht geladen werden. <button type="button" className="underline" onClick={() => void conflicts.refetch()}>Erneut versuchen</button></p>}
                    {conflicts.data && conflicts.data.length > 0 && (
                      <ul className="divide-y divide-border">
                        {conflicts.data.map((reservation) => (
                          <li key={reservation.id}>
                            <Link href={`/dashboard/reservations/${reservation.id}`} target="_blank" rel="noopener"
                              className="block rounded px-2 py-2 hover:bg-muted focus-visible:outline-2">
                              <span className="flex items-center gap-2 font-medium">
                                Reservierung #{reservation.number}
                                {reservation.firstName && ` · ${reservation.firstName} ${reservation.lastName ?? ""}`}
                                <ExternalLink className="size-3.5 shrink-0" aria-label="Öffnet in einem neuen Tab" />
                              </span>
                              <span className="text-muted-foreground">{time.format(reservation.startDate)} – {time.format(reservation.endDate)}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                    {vehicle.holdCount > 0 && <p>Das Fahrzeug ist auch durch offene Mietanfragen vorgemerkt.</p>}
                    {conflicts.data?.length === 0 && vehicle.holdCount === 0 && (
                      <p>Für dieses Fahrzeug wurde keine blockierende Reservierung gefunden.</p>
                    )}
                  </section>
                )}
              </div>
            )}

            {regularPrice !== undefined && (
              <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
                <div>
                  <p className="text-sm text-muted-foreground">Regulärer Mietpreis</p>
                  <p className="text-lg font-semibold">CHF {regularPrice.toFixed(2)}</p>
                </div>
                <label className="space-y-1 text-sm font-medium">
                  Vereinbarter Gesamtpreis
                  <input type="number" min="0" step="0.01" value={agreedPrice} onChange={(event) => setPriceOverride(event.target.value)}
                    className="bg-background border-input h-11 w-full rounded-md border px-3" />
                </label>
              </div>
            )}
            {hasPeriod && vehicle?.available && price.isError && <p className="text-sm">Der Mietpreis konnte nicht ermittelt werden. <button type="button" className="underline" onClick={() => void price.refetch()}>Erneut versuchen</button></p>}

            {productId && (
              <div className="space-y-3 rounded-lg border p-4" data-testid="stammkundenmiete-inklusive-km">
                <div>
                  <p className="font-medium">Inklusive Kilometer</p>
                  <p className="text-sm text-muted-foreground">
                    {mileage.isPending
                      ? "Vorschlag wird geladen …"
                      : kmDefault === undefined
                        ? "Ohne Angabe gilt die Vorgabe des Fahrzeugs."
                        : `Vorschlag nach Fahrzeug: ${kmDefault === 0 ? "unbegrenzt" : `${kmDefault} km pro Miettag`}.`}
                    {kmRate > 0 && ` Mehrkilometer werden bei der Rückgabe mit CHF ${kmRate.toFixed(2)} pro km berechnet.`}
                  </p>
                </div>
                <label className="block space-y-1 text-sm font-medium">
                  Inklusive Kilometer pro Miettag
                  <input type="number" min="1" max={KM_HOECHSTENS} step="1" inputMode="numeric" value={kmUnlimited ? "" : kmValue}
                    disabled={kmUnlimited} placeholder={kmUnlimited ? "unbegrenzt" : undefined}
                    onChange={(event) => setKmOverride(event.target.value)}
                    className="bg-background border-input h-11 w-full rounded-md border px-3 disabled:opacity-60" />
                </label>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="stammkundenmiete-unlimited-km"
                    checked={kmUnlimited}
                    onCheckedChange={(checked) => setUnlimitedOverride(checked === true)}
                  />
                  <label htmlFor="stammkundenmiete-unlimited-km" className="cursor-pointer text-sm">
                    Unbegrenzte Kilometer zusagen
                  </label>
                </div>
                {kmInvalid && <p className={cn("text-sm", unavailableText)}>Bitte eine ganze Zahl von 1 bis {KM_HOECHSTENS} eingeben oder «unbegrenzt» wählen.</p>}
                {kmSummary && rentalDays && dailyMileageAllowanceKm !== 0 && (
                  <p className="text-sm text-muted-foreground">Für den Zeitraum: {dailyMileageAllowanceKm! * rentalDays} km inklusive.</p>
                )}
              </div>
            )}

            <div className="space-y-2 rounded-lg border p-4" data-testid="stammkundenmiete-abholort">
              <label className="block space-y-1 text-sm font-medium" htmlFor="stammkundenmiete-abholort-feld">
                Abholort <span className="font-normal text-muted-foreground">(freiwillig)</span>
              </label>
              <input id="stammkundenmiete-abholort-feld" type="text" value={pickupAddress} maxLength={SELF_SERVICE_PICKUP_ADDRESS_MAX}
                onChange={(event) => { setPickupAddress(event.target.value); setPickupLocation(null); setPickupHint(""); }} placeholder="Strasse, Hausnummer, PLZ und Ort"
                className="bg-background border-input h-11 w-full rounded-md border px-3" />
              {locationPermission !== "denied" && locationPermission !== "unsupported" && (
                <button type="button" data-testid="stammkundenmiete-abholort-standort" disabled={isLocating}
                  onClick={() => locate((found) => {
                    setPickupLocation({ latitude: found.latitude, longitude: found.longitude });
                    setPickupHint("");
                    setPickupAddress((current) => found.address || current.trim() || found.latitude.toFixed(6) + ", " + found.longitude.toFixed(6));
                  })}
                  className="rounded-md border px-3 py-2 text-sm disabled:opacity-60">
                  {isLocating ? "Standort wird ermittelt …" : "Aktuellen Standort übernehmen"}
                </button>
              )}
              {pickupLocation && <p className="text-sm text-muted-foreground" data-testid="stammkundenmiete-abholort-gps">Standort übernommen ({pickupLocation.latitude.toFixed(5)}, {pickupLocation.longitude.toFixed(5)}).</p>}
              {pickupHint && <p role="status" className="text-sm text-amber-700" data-testid="stammkundenmiete-abholort-hinweis">{pickupHint}</p>}
              <p className="text-sm text-muted-foreground">Der Kunde sieht den Abholort auf seiner Seite nur zur Information und kann ihn nicht ändern. Ohne Eintrag erscheint dort nichts dazu.</p>
            </div>
          </CardContent>
        </Card>

        {message && <p role="status" className="rounded-lg border p-3 text-sm">{message}</p>}
        {url && (
          <Card>
            <CardContent className="space-y-2 p-5">
              <label className="text-sm font-medium" htmlFor="customer-rental-link">Personalisierter Kundenlink</label>
              <CustomerLinkField id="customer-rental-link" url={url}
                title={selectedCustomer ? `Kundenlink für ${selectedCustomer.firstName} ${selectedCustomer.lastName}` : "Kundenlink"} />
            </CardContent>
          </Card>
        )}
      </div>

      <Card className="lg:sticky lg:top-6">
        <CardContent className="space-y-5 p-5">
          <h2 className="text-xl font-semibold">Zusammenfassung</h2>
          <dl className="space-y-3 text-sm">
            <div><dt className="text-muted-foreground">Kunde</dt><dd className="font-medium">{selectedCustomer ? `${selectedCustomer.firstName} ${selectedCustomer.lastName}` : "Noch nicht ausgewählt"}</dd></div>
            <div><dt className="text-muted-foreground">Zeitraum</dt><dd className="font-medium">{startDate && endDate ? `${time.format(startDate)} – ${time.format(endDate)}` : "Noch nicht ausgewählt"}</dd></div>
            <div><dt className="text-muted-foreground">Fahrzeug</dt><dd className="font-medium">{selectedProduct?.name ?? "Noch nicht ausgewählt"}</dd></div>
            {kmSummary && <div><dt className="text-muted-foreground">Inklusive Kilometer</dt><dd className="font-medium">{kmSummary}</dd></div>}
            {pickupAddressValue && <div><dt className="text-muted-foreground">Abholort</dt><dd className="font-medium">{pickupAddressValue}</dd></div>}
          </dl>
          {regularPrice !== undefined && (
            <dl className="space-y-2 border-t pt-4">
              <div className="flex justify-between"><dt>Regulärer Preis</dt><dd>CHF {regularPrice.toFixed(2)}</dd></div>
              <div className="flex justify-between font-semibold"><dt>Vereinbart</dt><dd>CHF {Number(agreedPrice || regularPrice).toFixed(2)}</dd></div>
            </dl>
          )}
          <Button type="submit" className="w-full" disabled={pending || alreadyCreated || !customerId || !productId || invalidPeriod || kmInvalid || mileage.isFetching ||
            (hasPeriod && (fleet.isFetching || fleet.isError || !vehicle?.available || regularPrice === undefined))}>
            {pending ? "Wird erstellt …" : alreadyCreated ? "Kundenlink erstellt ✓" : "Kundenlink erstellen"}
          </Button>
          {alreadyCreated && <p className="text-sm text-muted-foreground">Der Link für diese Miete ist erstellt. Für eine weitere Miete Kunde, Fahrzeug oder Zeitraum ändern.</p>}
        </CardContent>
      </Card>
      <CustomerCreateDialog
        open={anlegen.offen}
        onOpenChange={(offen) => setAnlegen((vorher) => ({ ...vorher, offen }))}
        prefill={parseCustomerQuery(anlegen.suche)}
        onCreated={(kunde) => {
          setEigeneKunden((vorher) => [kunde, ...vorher]);
          setCustomerId(kunde.id);
        }}
        // v3: die E-Mail gehoert schon einem Kunden -> diesen waehlen (wie die Buchungsmaske).
        onUseExisting={(kundeId) => { setCustomerId(kundeId); setAnlegen((vorher) => ({ ...vorher, offen: false })); }}
      />
    </form>
  );
}
