"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { toastManager } from "../components/toast";
import { useUiLabels } from "../components/ui-labels-provider";

type UseCopyToClipboardOptions = {
  /** How long `copied` stays true after a copy, in milliseconds. */
  timeout?: number;
  /**
   * Falls back to a hidden textarea and `document.execCommand("copy")` when
   * the Clipboard API is missing or refuses (an insecure context, an old
   * webview, Safari on iPhone/iPad outside the tap). On by default (Elvis,
   * G10a, as `lib/util.clipboard` in elvis.13): on an iPhone a refused write
   * otherwise did nothing, without a word.
   */
  legacyFallback?: boolean;
  onCopy?: (text: string) => void;
  /**
   * Called when the text did not reach the clipboard. Without it the hook
   * shows a toast «Kopieren nicht möglich» (`UiLabels.copyFailed`) with the
   * text, so it can still be copied by hand -- never a silent failure.
   */
  onError?: (error: unknown) => void;
};

type UseCopyToClipboardResult = {
  /** Copies `text`; resolves to whether it reached the clipboard. */
  copy: (text: string) => Promise<boolean>;
  /** True for `timeout` ms after a successful copy. */
  copied: boolean;
  /** Clears `copied` (and its timer) right away. */
  reset: () => void;
};

function copyWithTextarea(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  // 16px: iOS does not zoom into the field when it takes the focus.
  textarea.style.fontSize = "16px";

  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(textarea);
  textarea.focus({ preventScroll: true });
  textarea.select();
  // iOS selects nothing with select() alone.
  textarea.setSelectionRange(0, text.length);

  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

function useCopyToClipboard({
  timeout = 2000,
  legacyFallback = true,
  onCopy,
  onError,
}: UseCopyToClipboardOptions = {}): UseCopyToClipboardResult {
  const { copyFailed } = useUiLabels();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Latest callbacks, so `copy` stays stable across renders.
  const onCopyRef = useRef(onCopy);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onCopyRef.current = onCopy;
    onErrorRef.current = onError;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // A copy that settles after unmount must not set state or start a timer.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  const reset = useCallback(() => {
    clearTimer();
    setCopied(false);
  }, [clearTimer]);

  const copy = useCallback(
    async (text: string) => {
      clearTimer();

      try {
        try {
          if (!navigator.clipboard?.writeText) {
            throw new Error("Clipboard API unavailable");
          }
          await navigator.clipboard.writeText(text);
        } catch (error) {
          if (!legacyFallback || !copyWithTextarea(text)) throw error;
        }
      } catch (error) {
        if (mountedRef.current) setCopied(false);
        if (onErrorRef.current) onErrorRef.current(error);
        else toastManager.add({ title: copyFailed, description: text, type: "error" });
        return false;
      }

      if (!mountedRef.current) {
        onCopyRef.current?.(text);
        return true;
      }

      // Another copy may have settled while this one was pending.
      clearTimer();
      setCopied(true);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, timeout);
      onCopyRef.current?.(text);
      return true;
    },
    [clearTimer, copyFailed, legacyFallback, timeout],
  );

  return { copy, copied, reset };
}

export { useCopyToClipboard, type UseCopyToClipboardOptions, type UseCopyToClipboardResult };
