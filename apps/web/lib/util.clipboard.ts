// Kopieren in die Zwischenablage -- auch auf iPhone und iPad (Safari).
//
// Warum ein eigener Helfer (20.12.2026): «Link kopieren» auf «Selbstmiete» tat
// auf dem iPhone nichts, ohne Meldung. Safari erlaubt das Schreiben in die
// Zwischenablage nur innerhalb der Nutzergeste (dem Tippen selbst). Wer erst
// auf den Server wartet und danach `navigator.clipboard.writeText` ruft, hat
// die Geste verloren: Safari wirft `NotAllowedError`, und ohne Fehlerbehandlung
// merkt niemand etwas.
//
// Regeln fuer Aufrufer:
// - `copyText` IM Klick-Handler aufrufen, vor jedem eigenen `await`.
// - Ist der Text schon bekannt: `copyText(text)`.
// - Kommt der Text erst vom Server: `copyText(promise)` -- dann wird ein
//   `ClipboardItem` mit dem noch offenen Versprechen geschrieben, das Safari
//   innerhalb der Geste annimmt und spaeter fuellt.
// - Das Ergebnis (`true`/`false`) IMMER sichtbar machen: «Kopiert» oder
//   «Kopieren nicht möglich» samt markiertem Text zum manuellen Kopieren.

type ClipboardSource = string | Promise<string>;

/** Letzter Rueckfall: unsichtbares Textfeld markieren und `execCommand("copy")`. */
export const legacyCopy = (text: string): boolean => {
  if (typeof document === "undefined" || !document.body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  // 16px verhindert, dass iOS beim Fokussieren hineinzoomt.
  textarea.style.cssText =
    "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;";
  document.body.appendChild(textarea);
  const selection = typeof document.getSelection === "function" ? document.getSelection() : null;
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  let copied = false;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    if (previous && selection) {
      selection.removeAllRanges();
      selection.addRange(previous);
    }
  }
  return copied;
};

const writeKnownText = (text: string): Promise<boolean> => {
  if (!text) return Promise.resolve(false);
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      return clipboard.writeText(text).then(
        () => true,
        () => legacyCopy(text),
      );
    } catch {
      return Promise.resolve(legacyCopy(text));
    }
  }
  return Promise.resolve(legacyCopy(text));
};

const writeAfterAwait = async (source: Promise<string>): Promise<boolean> => {
  let text: string;
  try {
    text = await source;
  } catch {
    return false;
  }
  return writeKnownText(text);
};

/**
 * Kopiert Text in die Zwischenablage. Synchron im Klick-Handler aufrufen.
 * Liefert `true`, wenn kopiert wurde, sonst `false` (dann manuell anbieten).
 * Ein abgelehntes `source`-Versprechen ergibt `false`, ohne Ausnahme.
 */
export const copyText = (source: ClipboardSource): Promise<boolean> => {
  if (typeof source === "string") return writeKnownText(source);

  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  const Item = typeof ClipboardItem === "undefined" ? undefined : ClipboardItem;
  if (clipboard && typeof clipboard.write === "function" && Item) {
    const blob = source.then((text) => {
      if (!text) throw new Error("empty clipboard text");
      return new Blob([text], { type: "text/plain" });
    });
    // Ablehnung wird unten ueber `source` behandelt; hier nur keine Konsolenwarnung.
    blob.catch(() => undefined);
    try {
      const item = new Item({ "text/plain": blob });
      return clipboard.write([item]).then(
        () => true,
        () => writeAfterAwait(source),
      );
    } catch {
      // Browser ohne Versprechen im ClipboardItem: unten weiter.
    }
  }
  return writeAfterAwait(source);
};

/** Markiert den Inhalt eines Eingabefelds, damit man ihn von Hand kopieren kann. */
export const selectFieldText = (field: HTMLInputElement | HTMLTextAreaElement | null | undefined) => {
  if (!field) return;
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, field.value.length);
  } catch {
    // Manche Feldtypen kennen keine Auswahl; dann bleibt es beim Fokus.
  }
};

/** `navigator.share` vorhanden? (Nur im Browser nach dem Einhaengen fragen.) */
export const canShareLink = (): boolean =>
  typeof navigator !== "undefined" && typeof navigator.share === "function";

/**
 * Teilt einen Link ueber das Teilen-Menue des Geraets.
 * Liefert "shared", "cancelled" (Nutzer hat abgebrochen) oder "failed".
 */
export const shareLink = async (data: { title?: string; text?: string; url: string }) => {
  if (!canShareLink()) return "failed" as const;
  try {
    await navigator.share(data);
    return "shared" as const;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return "cancelled" as const;
    return "failed" as const;
  }
};
