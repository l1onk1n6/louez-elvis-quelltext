"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, toastManager } from "@louez/ui";
import { FileTextIcon } from "@louez/ui/icons";

type ImportType = "customers" | "products";

export function CsvImportCard() {
  const t = useTranslations("dashboard.settings.export.import");
  const [type, setType] = useState<ImportType>("customers");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [rowErrors, setRowErrors] = useState<Array<{ row: number; message: string }>>([]);

  const handleImport = async () => {
    if (!file) {
      toastManager.add({ title: t("fileRequired"), type: "error" });
      return;
    }
    setBusy(true);
    setRowErrors([]);
    try {
      const form = new FormData();
      form.set("type", type);
      form.set("file", file);
      const response = await fetch("/api/import", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || t("failed"));
      const errorCount = result.errors?.length ?? 0;
      setRowErrors(result.errors ?? []);
      toastManager.add({
        title: t("complete", { created: result.created, updated: result.updated, errors: errorCount }),
        type: errorCount ? "error" : "success",
      });
      setFile(null);
    } catch (error) {
      toastManager.add({ title: error instanceof Error ? error.message : t("failed"), type: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
        <div className="space-y-2">
          <Label>{t("dataType")}</Label>
          <Select value={type} onValueChange={(value) => { if (value) setType(value as ImportType); }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="customers">{t("customers")}</SelectItem>
              <SelectItem value="products">{t("products")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="csv-import-file">{t("file")}</Label>
          <input id="csv-import-file" type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="block w-full text-sm" />
        </div>
        <Button onClick={handleImport} isPending={busy} pendingContent={t("importing")}>
          <FileTextIcon className="mr-2 h-4 w-4" />{t("button")}
        </Button>
        </div>
        {rowErrors.length > 0 && (
          <div className="max-h-48 overflow-auto rounded-md border border-destructive/30 p-3 text-sm">
            <p className="mb-2 font-medium">{t("rowErrors")}</p>
            <ul className="list-disc space-y-1 pl-5">
              {rowErrors.map((error, index) => (
                <li key={index}>{t("rowError", { row: error.row, message: error.message })}</li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
