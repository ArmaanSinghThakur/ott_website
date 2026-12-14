"use client";

import React, { useEffect, useRef, useState } from "react";
import Script from "next/script";
import { ShieldCheck, ArrowLeft, Loader2, AlertCircle } from "lucide-react";

interface HumanVerificationGateProps {
  title: string;
  slug: string;
  onVerified: () => void;
  onRedirectAway: () => void;
}

const SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY || "";

export default function HumanVerificationGate({
  title,
  slug,
  onVerified,
  onRedirectAway,
}: HumanVerificationGateProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<number | null>(null);

  const [scriptReady, setScriptReady] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleToken = async (token: string) => {
    setVerifying(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/security/verify-human", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ recaptcha_token: token }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "reCAPTCHA check failed");
      }
      onVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
      if (window.grecaptcha && widgetIdRef.current !== null) {
        window.grecaptcha.reset(widgetIdRef.current);
      }
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (window.grecaptcha) setScriptReady(true);
  }, []);

  useEffect(() => {
    if (!scriptReady || !SITE_KEY || !containerRef.current) return;
    if (widgetIdRef.current !== null) {
      window.grecaptcha?.reset(widgetIdRef.current);
      return;
    }

    window.grecaptcha?.ready(() => {
      if (!containerRef.current || widgetIdRef.current !== null) return;
      widgetIdRef.current = window.grecaptcha!.render(containerRef.current, {
        sitekey: SITE_KEY,
        theme: "dark",
        callback: (token: string) => handleToken(token),
        "expired-callback": () => setError("Challenge expired. Try again."),
      });
    });
  }, [scriptReady, slug]);

  return (
    <div className="relative w-full aspect-video min-h-[340px] rounded-2xl bg-zinc-950 border border-zinc-800 overflow-hidden flex items-center justify-center p-6">
      <Script
        src="https://www.google.com/recaptcha/api.js?render=explicit"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
      />

      <div className="relative z-10 w-full max-w-md bg-zinc-900/95 border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5 text-center">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400">
          <ShieldCheck className="w-6 h-6" />
        </div>

        <div className="space-y-1.5">
          <h3 className="text-lg font-extrabold text-white">
            Verify to Stream
          </h3>
          <p className="text-xs sm:text-sm text-zinc-400">
            Complete reCAPTCHA to unlock{" "}
            <span className="text-zinc-200 font-semibold">{title}</span>.
          </p>
        </div>

        <div className="flex justify-center min-h-[78px]">
          <div ref={containerRef} />
        </div>

        {verifying && (
          <div className="flex items-center justify-center gap-2 text-xs text-amber-400 font-semibold">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Authorizing stream...</span>
          </div>
        )}

        {error && (
          <div className="flex items-center justify-center gap-2 text-xs text-red-400">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="pt-2 border-t border-white/10 flex justify-center">
          <button
            type="button"
            onClick={onRedirectAway}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white font-medium transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Browse</span>
          </button>
        </div>
      </div>
    </div>
  );
}