"use client";

import React, { useState } from "react";
import { Film, Tv, Star, Play, ArrowUpRight, Layers } from "lucide-react";
import { MediaItem, ProviderHub } from "@/types/ott";
import PosterSwimlane from "@/components/PosterSwimlane";

interface ProviderChannelsSectionProps {
  hubs: ProviderHub[];
  selectedProvider: string | null;
  onSelectProvider: (provider: string | null) => void;
  onSelectItem: (item: MediaItem) => void;
}

type AppMediaFilter = "all" | "movie" | "show";

const APP_ACCENTS: Record<string, string> = {
  netflix: "from-red-600/25 border-red-500/40 text-red-400",
  "amazon prime video": "from-sky-500/25 border-sky-400/40 text-sky-300",
  "disney plus": "from-blue-600/25 border-blue-500/40 text-blue-300",
  "hbo max": "from-purple-600/25 border-purple-500/40 text-purple-300",
  "apple tv+": "from-zinc-500/25 border-zinc-400/40 text-zinc-200",
  hulu: "from-emerald-500/25 border-emerald-400/40 text-emerald-300",
  "paramount plus": "from-indigo-500/25 border-indigo-400/40 text-indigo-300",
  crunchyroll: "from-orange-500/25 border-orange-400/40 text-orange-300",
};

function getAccent(provider: string): string {
  return (
    APP_ACCENTS[provider.toLowerCase()] ||
    "from-amber-500/20 border-amber-400/40 text-amber-300"
  );
}

function PosterGrid({
  items,
  onSelectItem,
}: {
  items: MediaItem[];
  onSelectItem: (item: MediaItem) => void;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-5">
      {items.map((item) => (
        <button
          key={item.id}
          onClick={() => onSelectItem(item)}
          className="group text-left space-y-2 focus:outline-none"
        >
          <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 group-hover:border-amber-400/70 transition">
            <img
              src={item.poster_url}
              alt={item.title}
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
            <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-bold uppercase text-zinc-200 border border-white/10">
              {item.category === "show" ? "Series" : "Movie"}
            </span>
            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
              <div className="w-11 h-11 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center shadow-lg">
                <Play className="w-5 h-5 fill-zinc-950 ml-0.5" />
              </div>
            </div>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-zinc-100 truncate group-hover:text-amber-400 transition">
              {item.title}
            </h4>
            <div className="flex items-center justify-between text-xs text-zinc-400 mt-0.5">
              <span>{item.release_year}</span>
              <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                <Star className="w-3 h-3 fill-amber-400" />
                {Number(item.rating).toFixed(1)}
              </span>
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}

export default function ProviderChannelsSection({
  hubs,
  selectedProvider,
  onSelectProvider,
  onSelectItem,
}: ProviderChannelsSectionProps) {
  const [perHubFilter, setPerHubFilter] = useState<Record<string, AppMediaFilter>>({});
  const [detailFilter, setDetailFilter] = useState<AppMediaFilter>("all");

  if (!hubs.length) return null;

  // DEDICATED SINGLE-APP HUB (e.g., when user selects Netflix or Amazon Prime Video)
  if (selectedProvider) {
    const activeHub = hubs.find(
      (h) => h.provider.toLowerCase() === selectedProvider.toLowerCase()
    );

    if (!activeHub) {
      return (
        <div className="py-12 text-center text-sm text-zinc-400">
          No movies or series available under {selectedProvider} yet.
        </div>
      );
    }

    const accent = getAccent(activeHub.provider);

    return (
      <section className="space-y-8">
        {/* App Header Banner */}
        <div
          className={`p-6 rounded-2xl bg-gradient-to-r ${accent} to-zinc-900/90 border flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
        >
          <div className="space-y-1">
            <div className="text-xs font-bold uppercase tracking-widest opacity-80">
              Streaming Application Catalog
            </div>
            <h2 className="text-2xl sm:text-3xl font-black text-white">
              {activeHub.provider}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-300">
              {activeHub.total_count} available titles • {activeHub.movie_count}{" "}
              Movies & {activeHub.series_count} Series
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "all", label: `All (${activeHub.total_count})` },
                { id: "movie", label: `Movies (${activeHub.movie_count})` },
                { id: "show", label: `Series (${activeHub.series_count})` },
              ] as { id: AppMediaFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setDetailFilter(tab.id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                  detailFilter === tab.id
                    ? "bg-amber-400 text-zinc-950"
                    : "bg-zinc-950/70 text-zinc-300 hover:text-white border border-white/10"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Movies on this App */}
        {(detailFilter === "all" || detailFilter === "movie") &&
          activeHub.movies.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Film className="w-5 h-5 text-amber-400" />
                <h3 className="text-lg md:text-xl font-bold text-white">
                  Movies on {activeHub.provider} ({activeHub.movie_count})
                </h3>
              </div>
              <PosterGrid items={activeHub.movies} onSelectItem={onSelectItem} />
            </div>
          )}

        {/* Series on this App */}
        {(detailFilter === "all" || detailFilter === "show") &&
          activeHub.series.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Tv className="w-5 h-5 text-amber-400" />
                <h3 className="text-lg md:text-xl font-bold text-white">
                  Series on {activeHub.provider} ({activeHub.series_count})
                </h3>
              </div>
              <PosterGrid items={activeHub.series} onSelectItem={onSelectItem} />
            </div>
          )}
      </section>
    );
  }

  // HOME VIEW: Every Streaming App Section with All Its Available Movies & Series
  return (
    <section className="space-y-8 pt-2">
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <div className="flex items-center gap-2.5">
          <Layers className="w-5 h-5 text-amber-400" />
          <div>
            <h2 className="text-xl md:text-2xl font-extrabold text-white">
              Streaming Applications
            </h2>
            <p className="text-xs text-zinc-400">
              All available movies & series organized by platform
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-8">
        {hubs.map((hub, idx) => {
          const mode = perHubFilter[hub.provider] || "all";
          const items =
            mode === "movie"
              ? hub.movies
              : mode === "show"
              ? hub.series
              : [...hub.movies, ...hub.series];
          const accent = getAccent(hub.provider);

          return (
            <div
              key={hub.provider}
              className="p-4 sm:p-5 rounded-2xl bg-zinc-900/45 border border-white/10 space-y-4"
            >
              {/* App Channel Header + Inline Movies/Series Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className={`px-3 py-1 rounded-xl bg-gradient-to-r ${accent} border text-sm font-extrabold`}
                  >
                    {hub.provider}
                  </span>
                  <span className="text-xs text-zinc-400">
                    {hub.movie_count} Movies • {hub.series_count} Series
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: "all", label: `All (${hub.total_count})` },
                      { id: "movie", label: `Movies (${hub.movie_count})` },
                      { id: "show", label: `Series (${hub.series_count})` },
                    ] as { id: AppMediaFilter; label: string }[]
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() =>
                        setPerHubFilter((prev) => ({
                          ...prev,
                          [hub.provider]: tab.id,
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                        mode === tab.id
                          ? "bg-amber-400 text-zinc-950"
                          : "bg-zinc-950/80 text-zinc-400 hover:text-zinc-100 border border-white/10"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}

                  <button
                    onClick={() => onSelectProvider(hub.provider)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-semibold text-zinc-200 transition"
                  >
                    <span>View All</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Moving Carousel for All Movies & Series on this App */}
              <PosterSwimlane
                title={`${hub.provider} — ${
                  mode === "movie"
                    ? "Available Movies"
                    : mode === "show"
                    ? "Available Series"
                    : "All Movies & Series"
                }`}
                items={items}
                onSelectItem={onSelectItem}
                autoGlideDelayMs={4800 + idx * 700}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}