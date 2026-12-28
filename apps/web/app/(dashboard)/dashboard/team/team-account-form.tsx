"use client";

import { useState } from "react";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { Button, Input, toastManager } from "@louez/ui";

import { orpc } from "@/lib/orpc/react";

import { teamErrorKey } from "./util.team-errors";

/**
 * Elvis: ein Teammitglied direkt mit Konto und Startpasswort anlegen (wie
 * elvis.9), neben der v3-Einladung per E-Mail. Hat die Adresse schon ein
 * Konto, wird sie sofort Mitglied.
 */
export const TeamAccountForm = ({ readOnly = false }: { readOnly?: boolean }) => {
  const t = useTranslations("dashboard.team");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const mutation = useMutation(
    orpc.dashboard.team.createMemberAccount.mutationOptions({
      onSuccess: () => {
        setName("");
        setEmail("");
        setPassword("");
        setOpen(false);
        toastManager.add({ title: t("memberAdded"), type: "success" });
        router.refresh();
      },
      onError: (error) => {
        const { scope, key, values } = teamErrorKey(error);
        toastManager.add({
          title:
            scope === "team" && t.has(key)
              ? t(key, values)
              : scope === "errors" && tErrors.has(key)
                ? tErrors(key)
                : tErrors("generic"),
          type: "error",
        });
      },
    }),
  );

  if (!open) {
    return (
      <Button variant="outline" size="sm" disabled={readOnly} onClick={() => setOpen(true)}>
        {t("addMember")}
      </Button>
    );
  }

  const valid = name.trim().length > 0 && email.includes("@") && password.length >= 12;

  return (
    <form
      className="bg-muted grid gap-s p-l corner-l sm:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || readOnly) return;
        mutation.mutate({ name: name.trim(), email: email.trim().toLowerCase(), password });
      }}
    >
      <p className="text-muted-foreground text-body-s sm:col-span-3">{t("addMemberHint")}</p>
      <Input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={t("namePlaceholder")}
        autoComplete="off"
        aria-label={t("namePlaceholder")}
      />
      <Input
        type="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder={t("emailPlaceholder")}
        autoComplete="off"
        aria-label={t("emailPlaceholder")}
      />
      <Input
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder={t("passwordPlaceholder")}
        autoComplete="new-password"
        minLength={12}
        aria-label={t("passwordAriaLabel")}
      />
      <div className="flex justify-end gap-s sm:col-span-3">
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          {t("cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={!valid || readOnly} isPending={mutation.isPending}>
          {t("addMember")}
        </Button>
      </div>
    </form>
  );
};
