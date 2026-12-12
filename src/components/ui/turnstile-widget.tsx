"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Cloudflare Turnstile widget (Phase 0 foundation; first used by the Help Desk form, Feature 5).
 *
 * The site key is NEXT_PUBLIC_TURNSTILE_SITE_KEY, inlined at BUILD time: it must be set where
 * `npm run cf:build` runs (a Worker variable has no effect on client code). Without it the widget
 * renders an "unavailable" note and the server refuses the submission anyway
 * (src/lib/security/public-write.ts). The token goes into the hidden `cf-turnstile-response` input.
 */

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      size?: "normal" | "compact" | "flexible";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export function TurnstileWidget({ action }: { action: string }) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState("");
  const [loaded, setLoaded] = useState(false);

  const render = useCallback(() => {
    if (!siteKey || !container.current || !window.turnstile || widget.current) return;
    widget.current = window.turnstile.render(container.current, {
      sitekey: siteKey,
      action,
      size: "flexible",
      callback: setToken,
      "expired-callback": () => setToken(""),
      "error-callback": () => setToken(""),
    });
  }, [action, siteKey]);

  useEffect(() => {
    // `window.turnstile` is already there when the widget is remounted (a fresh token after a
    // failed submission): the script's onLoad does not fire twice.
    if (loaded || window.turnstile) render();
    return () => {
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [loaded, render]);

  if (!siteKey) {
    return (
      <p className="type-body-sm text-fg-muted">
        This form is temporarily unavailable (spam protection is not configured).
      </p>
    );
  }
  return (
    <>
      <Script src={SCRIPT_URL} strategy="afterInteractive" onLoad={() => setLoaded(true)} />
      <div ref={container} />
      <input type="hidden" name="cf-turnstile-response" value={token} readOnly />
    </>
  );
}
