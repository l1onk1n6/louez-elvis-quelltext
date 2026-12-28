"use client";

import { useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@louez/ui";
import { updateSmtpSettings } from "./smtp-actions";

type PublicSettings = { host: string; port: number; secure: boolean; user: string; from: string };

export function SmtpSettingsForm({ settings }: { settings: PublicSettings | null }) {
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [configured, setConfigured] = useState(Boolean(settings));

  return (
    <Card>
      <CardHeader><CardTitle>SMTP-Mailversand</CardTitle></CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          setPending(true);
          setStatus("");
          try {
            const result = await updateSmtpSettings(new FormData(form));
            if (result.saved) {
              setConfigured(true);
              const password = form.elements.namedItem("password");
              if (password instanceof HTMLInputElement) password.value = "";
              setStatus("SMTP-Verbindung geprüft und Zugangsdaten verschlüsselt gespeichert.");
            } else {
              setStatus(result.error ?? "Die Einstellungen konnten nicht gespeichert werden.");
            }
          } catch {
            setStatus("Die Einstellungen konnten nicht gespeichert werden.");
          } finally {
            setPending(false);
          }
        }}>
          <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">SMTP-Server<Input name="host" required defaultValue={settings?.host} placeholder="smtp.example.ch" /></label>
            <label className="space-y-1 text-sm">Port<Input name="port" type="number" required min={1} max={65535} defaultValue={settings?.port ?? 587} /></label>
            <label className="space-y-1 text-sm">Benutzername<Input name="user" required autoComplete="username" defaultValue={settings?.user} /></label>
            <label className="space-y-1 text-sm">Passwort<Input name="password" required={!configured} type="password" autoComplete="new-password" placeholder={configured ? "Leer lassen, um es beizubehalten" : undefined} /></label>
            <label className="space-y-1 text-sm">Absenderadresse<Input name="from" required type="email" defaultValue={settings?.from} /></label>
            <label className="space-y-1 text-sm">Verschlüsselung
              <select name="security" defaultValue={settings?.secure ? "tls" : "starttls"} className="h-10 w-full rounded-md border bg-background px-3">
                <option value="starttls">STARTTLS</option><option value="tls">TLS direkt</option>
              </select>
            </label>
          </fieldset>
          <Button type="submit" disabled={pending}>{pending ? "Verbindung wird geprüft …" : "Verbindung prüfen und speichern"}</Button>
          {status && <p role="status" className="text-sm">{status}</p>}
        </form>
      </CardContent>
    </Card>
  );
}
