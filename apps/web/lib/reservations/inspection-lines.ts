/**
 * Die Zeilen eines Protokolls: je zugewiesene Einheit eine, dazu eine fuer die noch nicht
 * zugewiesene Menge; eine Position ohne Einheiten ist eine Zeile. Bis elvis.18 stand diese
 * Regel nur im Rueckgabe-Assistenten (inspection/[type]/page.tsx); seit elvis.19 baut die
 * Rueckgabe per Link ihre Abschnitte mit derselben Funktion. Freie Positionen ohne Produkt
 * filtert der Aufrufer vorher heraus.
 */
export type InspectionLine<T> = {
  /** Eindeutig in der Buchung: die Position, bei einer Einheit `<Position>-<Einheit>`. */
  id: string;
  reservationItemId: string;
  quantity: number;
  productUnitId: string | null;
  unitIdentifier: string | null;
  item: T;
};

export function expandInspectionLines<T extends { id: string; quantity: number }>(
  items: readonly T[],
  assignedUnitsByItemId: ReadonlyMap<string, ReadonlyArray<{ productUnitId: string; identifier: string }>>,
): InspectionLine<T>[] {
  return items.flatMap<InspectionLine<T>>((item) => {
    const units = assignedUnitsByItemId.get(item.id) ?? [];
    const whole: InspectionLine<T> = {
      id: item.id,
      reservationItemId: item.id,
      quantity: item.quantity,
      productUnitId: null,
      unitIdentifier: null,
      item,
    };
    if (units.length === 0) return [whole];

    const unitRows = units.map((unit) => ({
      id: `${item.id}-${unit.productUnitId}`,
      reservationItemId: item.id,
      quantity: 1,
      productUnitId: unit.productUnitId,
      unitIdentifier: unit.identifier,
      item,
    }));
    const unassignedQuantity = item.quantity - units.length;
    if (unassignedQuantity <= 0) return unitRows;
    return [...unitRows, { ...whole, quantity: unassignedQuantity }];
  });
}
