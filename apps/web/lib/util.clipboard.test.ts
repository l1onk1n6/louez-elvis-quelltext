import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { copyText, legacyCopy, shareLink } from "./util.clipboard";

// Safari nimmt die Zwischenablage nur innerhalb der Nutzergeste an. Die Faelle
// unten pruefen deshalb vor allem, dass der Schreibaufruf SYNCHRON erfolgt --
// also bevor irgendein Versprechen aufgeloest ist -- und dass jeder Fehlweg
// `false` liefert statt still zu scheitern.

const originals = {
  navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
  document: Object.getOwnPropertyDescriptor(globalThis, "document"),
  ClipboardItem: Object.getOwnPropertyDescriptor(globalThis, "ClipboardItem"),
};

const setGlobal = (name: keyof typeof originals, value: unknown) => {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
};

afterEach(() => {
  for (const [name, descriptor] of Object.entries(originals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  }
});

const fakeDocument = (execResult: boolean) => {
  const calls: string[] = [];
  const doc = {
    body: { appendChild: () => calls.push("append") },
    createElement: () => ({
      value: "",
      style: {} as Record<string, string>,
      setAttribute: () => undefined,
      focus: () => undefined,
      select: () => calls.push("select"),
      setSelectionRange: () => undefined,
      remove: () => calls.push("remove"),
    }),
    getSelection: () => null,
    execCommand: (command: string) => {
      calls.push(`exec:${command}`);
      return execResult;
    },
  };
  return { doc, calls };
};

class FakeClipboardItem {
  readonly items: Record<string, Promise<Blob>>;
  constructor(items: Record<string, Promise<Blob>>) {
    this.items = items;
  }
}

test("bekannter Text: writeText wird synchron aufgerufen und meldet true", async () => {
  const written: string[] = [];
  setGlobal("navigator", { clipboard: { writeText: async (text: string) => void written.push(text) } });
  const pending = copyText("https://example.test/a");
  assert.deepEqual(written, ["https://example.test/a"], "Aufruf muss vor dem ersten await liegen");
  assert.equal(await pending, true);
});

test("writeText abgelehnt: Rueckfall execCommand('copy')", async () => {
  setGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("NotAllowedError")) } });
  const { doc, calls } = fakeDocument(true);
  setGlobal("document", doc);
  assert.equal(await copyText("abc"), true);
  assert.ok(calls.includes("exec:copy"));
  assert.ok(calls.includes("remove"), "Hilfsfeld wird wieder entfernt");
});

test("alles abgelehnt: false statt stillem Scheitern", async () => {
  setGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("NotAllowedError")) } });
  setGlobal("document", fakeDocument(false).doc);
  assert.equal(await copyText("abc"), false);
});

test("ohne Clipboard-API und ohne document: false", async () => {
  setGlobal("navigator", {});
  setGlobal("document", undefined);
  assert.equal(await copyText("abc"), false);
  assert.equal(legacyCopy("abc"), false);
});

test("leerer Text wird nicht kopiert", async () => {
  let called = false;
  setGlobal("navigator", { clipboard: { writeText: async () => void (called = true) } });
  assert.equal(await copyText(""), false);
  assert.equal(called, false);
});

test("Text vom Server: ClipboardItem wird synchron mit offenem Versprechen geschrieben", async () => {
  const items: FakeClipboardItem[] = [];
  setGlobal("ClipboardItem", FakeClipboardItem);
  setGlobal("navigator", {
    clipboard: {
      write: async (list: FakeClipboardItem[]) => {
        items.push(...list);
        await list[0].items["text/plain"];
      },
      writeText: async () => assert.fail("writeText darf hier nicht noetig sein"),
    },
  });
  let resolve!: (value: string) => void;
  const source = new Promise<string>((r) => (resolve = r));
  const pending = copyText(source);
  assert.equal(items.length, 1, "write muss vor dem Aufloesen erfolgen");
  resolve("https://example.test/link");
  assert.equal(await pending, true);
  const blob = await items[0].items["text/plain"];
  assert.equal(await blob.text(), "https://example.test/link");
});

test("Text vom Server, Serverfehler: false, keine Ausnahme", async () => {
  setGlobal("ClipboardItem", FakeClipboardItem);
  setGlobal("navigator", {
    clipboard: {
      write: async (list: FakeClipboardItem[]) => {
        await list[0].items["text/plain"];
      },
      writeText: async () => assert.fail("bei Serverfehler nichts schreiben"),
    },
  });
  assert.equal(await copyText(Promise.reject(new Error("notFound"))), false);
});

test("Text vom Server ohne ClipboardItem: writeText nach dem Warten", async () => {
  const written: string[] = [];
  setGlobal("ClipboardItem", undefined);
  setGlobal("navigator", { clipboard: { writeText: async (text: string) => void written.push(text) } });
  assert.equal(await copyText(Promise.resolve("spaet")), true);
  assert.deepEqual(written, ["spaet"]);
});

test("ClipboardItem abgelehnt: Rueckfall auf writeText", async () => {
  const written: string[] = [];
  setGlobal("ClipboardItem", FakeClipboardItem);
  setGlobal("navigator", {
    clipboard: {
      write: () => Promise.reject(new Error("NotAllowedError")),
      writeText: async (text: string) => void written.push(text),
    },
  });
  assert.equal(await copyText(Promise.resolve("x")), true);
  assert.deepEqual(written, ["x"]);
});

test("shareLink: Abbruch ist kein Fehler, fehlende API schon", async () => {
  setGlobal("navigator", {
    share: () => Promise.reject(Object.assign(new Error("abort"), { name: "AbortError" })),
  });
  assert.equal(await shareLink({ url: "https://example.test" }), "cancelled");
  setGlobal("navigator", { share: async () => undefined });
  assert.equal(await shareLink({ url: "https://example.test" }), "shared");
  setGlobal("navigator", {});
  assert.equal(await shareLink({ url: "https://example.test" }), "failed");
});
