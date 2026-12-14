"use client";

import React, { useEffect, useRef, useState } from "react";
import { Star, Play, ChevronLeft, ChevronRight } from "lucide-react";
import { MediaItem } from "@/types/ott";

interface PosterSwimlaneProps {
  title: string;
  items: MediaItem[];
  onSelectItem: (item: MediaItem) => void;
  autoGlideDelayMs?: number;
}

export default function PosterSwimlane({
  title,
  items,
  onSelectItem,
  autoGlideDelayMs = 4500,
}: PosterSwimlaneProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState(false);

  const slideBy = (delta: number) => {
    const el = rowRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) return;

    if (delta > 0 && el.scrollLeft + delta >= maxScroll - 10) {
      el.scrollTo({ left: 0, behavior: "smooth" });
    } else {
      el.scrollBy({ left: delta, behavior: "smooth" });
    }
  };

  useEffect(() => {
    if (hovered || items.length <= 4) return;
    const timer = setInterval(() => {
      slideBy(380);
    }, autoGlideDelayMs);
    return () => clearInterval(timer);
  }, [hovered, items.length, autoGlideDelayMs]);

  if (!items.length) return null;

  return (
    <section
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="relative space-y-3 group/lane"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg md:text-xl font-bold text-white">{title}</h2>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => slideBy(-540)}
            aria-label={`Scroll ${title} left`}
            className="p-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800 hover:border-amber-400/60 text-zinc-300 hover:text-white transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={() => slideBy(540)}
            aria-label={`Scroll ${title} right`}
            className="p-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800 hover:border-amber-400/60 text-zinc-300 hover:text-white transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={rowRef}
        className="flex gap-4 overflow-x-auto pb-2 scrollbar-none scroll-smooth snap-x"
      >
        {items.map((item) => (
          <button
            key={item.id}
            onClick={() => onSelectItem(item)}
            className="group snap-start flex-shrink-0 w-36 sm:w-44 text-left space-y-2 focus:outline-none transition-transform duration-300 hover:-translate-y-1"
          >
            <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800/80 group-hover:border-amber-400/70 transition shadow-md">
              <img
                src={item.poster_url}
                alt={item.title}
                loading="lazy"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
              />

              <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[10px] font-semibold text-zinc-200 border border-white/10">
                {item.provider}
              </span>

              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <div className="w-11 h-11 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center shadow-lg transform scale-90 group-hover:scale-100 transition-transform">
                  <Play className="w-5 h-5 fill-zinc-950 ml-0.5" />
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-zinc-100 truncate group-hover:text-amber-400 transition">
                {item.title}
              </h3>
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
    </section>
  );
}