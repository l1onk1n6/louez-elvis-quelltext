"use client";

import { useState } from "react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@louez/ui";
import { DownloadIcon } from "@louez/ui/icons";

export function InvoiceExportCard() {
  const [startDate, setStartDate] = useState("");

  return (
    <Card>
      <CardHeader>
        <CardTitle>Rechnungen und Gutschriften</CardTitle>
        <CardDescription>Original-PDFs und Excel-kompatible CSV-Übersichten. Der Zeitraum richtet sich nach dem Belegdatum.</CardDescription>
      </CardHeader>
      <CardContent>
        <form method="get" action="/api/export/invoices" className="flex flex-wrap items-end gap-4">
          <label className="min-w-36 flex-1 space-y-1 text-sm">
            <span>Von</span>
            <Input name="startDate" type="date" required value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          </label>
          <label className="min-w-36 flex-1 space-y-1 text-sm">
            <span>Bis</span>
            <Input name="endDate" type="date" required min={startDate || undefined} />
          </label>
          <Button type="submit"><DownloadIcon className="size-4" /> ZIP herunterladen</Button>
        </form>
      </CardContent>
    </Card>
  );
}
