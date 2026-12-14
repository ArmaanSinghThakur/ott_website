"use client";

import React from "react";
import { Tv2 } from "lucide-react";
import { ProviderHub } from "@/types/ott";

interface ProviderBarProps {
  providers: string[];
  providerHubs?: ProviderHub[];
  selectedProvider: string | null;
  onSelectProvider: (provider: string | null) => void;
}

export default function ProviderBar({
  providers,
  providerHubs = [],
  selectedProvider,
  onSelectProvider,
}: ProviderBarProps) {
  const countsMap = new Map<string, ProviderHub>(
    providerHubs.map((h) => [h.provider.toLowerCase(), h])
  );

  // Order apps that have titles first, followed by the rest of the provider strip
  const sortedProviders = [...providers].sort((a, b) => {
    const aCount = countsMap.get(a.toLowerCase())?.total_count ?? 0;
    const bCount = countsMap.get(b.toLowerCase())?.total_count ?? 0;
    if (aCount > 0 && bCount === 0) return -1;
    if (aCount === 0 && bCount > 0) return 1;
    return bCount - aCount;
  });

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Tv2 className="w-5 h-5 text-amber-400" />
          <h2 className="text-lg md:text-xl font-bold text-white">
            Browse by Streaming App
          </h2>
        </div>
        {selectedProvider && (
          <button
            onClick={() => onSelectProvider(null)}
            className="text-xs font-semibold text-amber-400 hover:underline"
          >
            ← Show All Apps ({selectedProvider})
          </button>
        )}
      </div>

      <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-none">
        {sortedProviders.map((provider) => {
          const active = selectedProvider === provider;
          const hub = countsMap.get(provider.toLowerCase());
          const total = hub?.total_count ?? 0;

          return (
            <button
              key={provider}
              onClick={() => onSelectProvider(active ? null : provider)}
              className={`flex-shrink-0 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-all flex items-center gap-2 ${
                active
                  ? "bg-amber-500/20 border-amber-400 text-amber-300 shadow-md shadow-amber-500/10"
                  : total > 0
                  ? "bg-zinc-900/95 border-zinc-700/80 hover:border-amber-400/60 text-zinc-100"
                  : "bg-zinc-900/50 border-zinc-800/70 hover:border-zinc-700 text-zinc-400"
              }`}
            >
              <span>{provider}</span>
              {total > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold ${
                    active
                      ? "bg-amber-400 text-zinc-950"
                      : "bg-zinc-800 text-amber-400"
                  }`}
                >
                  {total}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}