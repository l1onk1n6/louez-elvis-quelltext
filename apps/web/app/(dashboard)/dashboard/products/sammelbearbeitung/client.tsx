"use client";

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@louez/ui";
import { bulkEditProducts } from "../bulk-edit-actions";

type Product = { id: string; name: string; categoryName: string | null; price: string; quantity: number };

export function BulkEditClient({ products, categories }: { products: Product[]; categories: { id: string; name: string }[] }) {
  return (
    <form action={bulkEditProducts} className="space-y-5">
      <Card>
        <CardHeader><CardTitle>Produkte gesammelt bearbeiten</CardTitle><CardDescription>Markieren Sie die Produkte und füllen Sie nur die Felder aus, die geändert werden sollen. Leere Felder bleiben unverändert.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">Kategorie
              <select name="categoryId" defaultValue="__unchanged__" className="h-10 w-full rounded-md border bg-background px-3">
                <option value="__unchanged__">Unverändert lassen</option><option value="__none__">Keine Kategorie</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm">Tagespreis (CHF)<input name="price" inputMode="decimal" placeholder="Unverändert lassen" className="h-10 w-full rounded-md border bg-background px-3" /></label>
            <label className="space-y-1 text-sm">Kaution (CHF)<input name="deposit" inputMode="decimal" placeholder="Unverändert lassen" className="h-10 w-full rounded-md border bg-background px-3" /></label>
            <label className="space-y-1 text-sm">Bestand<input name="quantity" inputMode="numeric" placeholder="Unverändert lassen" className="h-10 w-full rounded-md border bg-background px-3" /></label>
            <label className="space-y-1 text-sm">Status<select name="status" defaultValue="" className="h-10 w-full rounded-md border bg-background px-3"><option value="">Unverändert lassen</option><option value="active">Aktiv</option><option value="draft">Entwurf</option><option value="archived">Archiviert</option></select></label>
            <label className="space-y-1 text-sm sm:col-span-2">Beschreibung (nur ändern, wenn ein neuer Text eingetragen wird)<textarea name="description" placeholder="Leer lassen, um die Beschreibung nicht zu ändern" className="min-h-20 w-full rounded-md border bg-background px-3 py-2" /></label>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Produkte auswählen</CardTitle><CardDescription>{products.length} Produkte angezeigt. Änderungen gelten nur für angehakte Produkte.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <label className="flex items-center gap-2 rounded-md border p-3 text-sm font-medium"><input type="checkbox" onChange={(event) => { const checked = event.currentTarget.checked; document.querySelectorAll<HTMLInputElement>('input[name="productIds"]').forEach((input) => { input.checked = checked; }); }} />Alle auswählen</label>
          {products.map((product) => <label key={product.id} className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm"><span className="flex items-center gap-3"><input type="checkbox" name="productIds" value={product.id} /><span><span className="block font-medium">{product.name}</span><span className="text-muted-foreground">{product.categoryName ?? "Ohne Kategorie"} · CHF {product.price} · Bestand {product.quantity}</span></span></span></label>)}
        </CardContent>
      </Card>
      <Button type="submit">Auswahl aktualisieren</Button>
    </form>
  );
}
