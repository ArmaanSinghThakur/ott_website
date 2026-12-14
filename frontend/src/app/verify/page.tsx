"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Script from "next/script";
import { ShieldCheck, AlertCircle, Loader2, Lock } from "lucide-react";

declare global {
  interface Window {
    grecaptcha?: {
      ready: (cb: () => void) => void;
      render: (
        container: HTMLElement,
        params: {
          sitekey: string;
          theme?: "dark" | "light";
          callback: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        }
      ) => number;
      reset: (widgetId?: number) => void;
    };
  }
}

const SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY || "";

function VerificationCheckpointContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawNext = searchParams.get("next") || "/";
  const safeNext =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";

  const captchaContainerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<number | null>(null);

  const [scriptLoaded, setScriptLoaded] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitCaptchaToken = async (recaptchaToken: string) => {
    setVerifying(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/security/verify-human", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ recaptcha_token: recaptchaToken }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || "Verification failed. Please try again.");
      }

      router.replace(safeNext);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
      if (window.grecaptcha && widgetIdRef.current !== null) {
        window.grecaptcha.reset(widgetIdRef.current);
      }
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (!scriptLoaded || !SITE_KEY || !captchaContainerRef.current) return;
    if (widgetIdRef.current !== null) return;

    window.grecaptcha?.ready(() => {
      if (!captchaContainerRef.current || widgetIdRef.current !== null) return;
      widgetIdRef.current = window.grecaptcha!.render(
        captchaContainerRef.current,
        {
          sitekey: SITE_KEY,
          theme: "dark",
          callback: (token: string) => submitCaptchaToken(token),
          "expired-callback": () =>
            setError("reCAPTCHA expired. Please check the box again."),
          "error-callback": () =>
            setError("Network error loading reCAPTCHA. Refresh and retry."),
        }
      );
    });
  }, [scriptLoaded]);

  useEffect(() => {
    if (window.grecaptcha) {
      setScriptLoaded(true);
    }
  }, []);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
      <Script
        src="https://www.google.com/recaptcha/api.js?render=explicit"
        strategy="afterInteractive"
        onLoad={() => setScriptLoaded(true)}
      />

      <div className="w-full max-w-md bg-zinc-900 border border-white/10 rounded-2xl p-7 shadow-2xl space-y-6 text-center">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400">
          <ShieldCheck className="w-7 h-7" />
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-400">
            Security Gateway
          </div>
          <h1 className="text-2xl font-black text-white">
            Complete Security Check
          </h1>
          <p className="text-sm text-zinc-400">
            Verify with Google reCAPTCHA to block automated bots and protect
            active accounts.
          </p>
        </div>

        {!SITE_KEY ? (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            Missing <code>NEXT_PUBLIC_RECAPTCHA_SITE_KEY</code> environment
            variable.
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center min-h-[84px] py-2">
            <div ref={captchaContainerRef} />
          </div>
        )}

        {verifying && (
          <div className="flex items-center justify-center gap-2 text-xs text-amber-400 font-semibold">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Validating cryptographic session...</span>
          </div>
        )}

        {error && (
          <div className="flex items-center justify-center gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="pt-2 border-t border-white/10 flex items-center justify-center gap-1.5 text-[11px] text-zinc-500">
          <Lock className="w-3.5 h-3.5" />
          <span>TLS Encrypted &bull; Single-Session Account Protection</span>
        </div>
      </div>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-zinc-950 text-zinc-400 flex items-center justify-center text-sm">
          Initializing security gateway...
        </div>
      }
    >
      <VerificationCheckpointContent />
    </Suspense>
  );
}