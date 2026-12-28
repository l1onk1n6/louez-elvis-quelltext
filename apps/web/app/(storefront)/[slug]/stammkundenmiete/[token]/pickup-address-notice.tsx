/** Abholort vom Personal, beim Kunden nur zur Information (nicht aenderbar). Ohne Eintrag: nichts. */
export function PickupAddressNotice({ address }: { address?: string | null }) {
  const value = address?.trim();
  if (!value) return null;
  return <section className="space-y-1 rounded-lg border p-4 text-sm" data-testid="stammkundenmiete-abholort-anzeige"><p className="text-muted-foreground">Abholort</p><p className="font-medium">{value}</p></section>;
}
