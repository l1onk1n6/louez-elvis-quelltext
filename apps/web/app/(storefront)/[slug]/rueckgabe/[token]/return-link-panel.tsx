"use client";

import { useRouter } from "next/navigation";

import { CustomerReturnForm } from "@/components/storefront/customer-return-form";
import type { ReturnSection } from "@/lib/reservations/return-link-model";

import { submitReturnLink } from "./actions";

export function ReturnLinkPanel({
  storeSlug,
  token,
  requiresOdometer,
  sections,
}: {
  storeSlug: string;
  token: string;
  requiresOdometer: boolean;
  sections: ReturnSection[];
}) {
  const router = useRouter();
  const showTitles = sections.length > 1;
  return (
    <CustomerReturnForm
      requiresOdometer={requiresOdometer}
      sections={sections.map((section) => ({
        key: section.key,
        title: showTitles ? section.title : undefined,
        kind: section.kind,
        photoLabels: section.photoLabels,
        allowsAdditionalPhotos: section.allowsAdditionalPhotos,
      }))}
      onSubmit={async (payload) => {
        const result = await submitReturnLink(storeSlug, token, payload);
        if (!("success" in result)) return { error: result.error };
        const charges = [
          result.excessKm > 0 ? `Mehrkilometer: ${result.excessKm} km · CHF ${result.mileageAmount.toFixed(2)}.` : null,
          result.lateDays > 0
            ? `Verspätung: ${result.lateDays === 1 ? "1 Tag" : `${result.lateDays} Tage`} · CHF ${result.lateAmount.toFixed(2)}.`
            : null,
        ].filter(Boolean);
        return { message: ["Rückgabe abgeschlossen. Vielen Dank!", ...charges].join(" ") };
      }}
      onSuccess={() => router.refresh()}
    />
  );
}
