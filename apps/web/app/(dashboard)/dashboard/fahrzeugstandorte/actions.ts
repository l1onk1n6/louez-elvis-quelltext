"use server";

import { db, pajVehicleAssignments } from "@louez/db";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getPajFleet } from "@/lib/integrations/paj/client";
import { currentUserHasPermission, getCurrentStore } from "@/lib/store-context";

import { listVehicles } from "./data";

const assignment = z.object({
  vehicleKey: z.string().regex(/^(?:unit|product):[A-Za-z0-9_-]{21}$/),
  deviceId: z.string().regex(/^\d{1,16}$/).or(z.literal("")),
});

export async function assignPajDevice(formData: FormData) {
  const store = await getCurrentStore();
  if (!store || !(await currentUserHasPermission("manage_settings"))) {
    return { error: "Sie dürfen keine PAJ-Geräte zuordnen." };
  }
  const result = assignment.safeParse({
    vehicleKey: formData.get("vehicleKey"),
    deviceId: formData.get("deviceId"),
  });
  if (!result.success) return { error: "Ungültige Fahrzeug- oder Geräteauswahl." };

  const { vehicleKey, deviceId } = result.data;
  const vehicle = (await listVehicles(store.id)).find((row) => row.vehicleKey === vehicleKey);
  if (!vehicle?.assignable) return { error: "Dieses Fahrzeug ist keiner einzeln verfolgbaren Einheit zugeordnet." };
  if (deviceId) {
    const { fleet, available } = await getPajFleet(store.slug);
    if (!available || !fleet?.devices.some((item) => String(item.id) === deviceId)) {
      return { error: "Das ausgewählte Gerät ist im verbundenen PAJ-Konto nicht verfügbar." };
    }
  }

  const existing = and(eq(pajVehicleAssignments.storeId, store.id), eq(pajVehicleAssignments.vehicleKey, vehicleKey));
  try {
    await db.transaction(async (tx) => {
      await tx.delete(pajVehicleAssignments).where(existing);
      if (deviceId) await tx.insert(pajVehicleAssignments).values({ storeId: store.id, vehicleKey, deviceId });
    });
  } catch {
    return { error: "Die Zuordnung konnte nicht gespeichert werden. Prüfen Sie, ob das Gerät bereits zugeordnet ist." };
  }
  revalidatePath("/dashboard/fahrzeugstandorte");
  return { success: true };
}
