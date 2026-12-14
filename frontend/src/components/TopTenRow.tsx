"use client";

import React, { useEffect, useRef, useState } from "react";
import { Star, ChevronLeft, ChevronRight } from "lucide-react";
import { MediaItem } from "@/types/ott";

interface TopTenRowProps {
  items: MediaItem[];
  onSelectItem: (item: MediaItem) => void;
}

export default function TopTenRow({ items, onSelectItem }: TopTenRowProps) {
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
    if (hovered || items.length <= 3) return;
    const timer = setInterval(() => slideBy(420), 5500);
    return () => clearInterval(timer);
  }, [hovered, items.length]);

  if (!items.length) return null;

  return (
    <section
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="space-y-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg md:text-xl font-bold text-white">
          Top 10 on Cinejoy today
        </h2>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => slideBy(-480)}
            aria-label="Scroll Top 10 left"
            className="p-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800 hover:border-amber-400/60 text-zinc-300 hover:text-white transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={() => slideBy(480)}
            aria-label="Scroll Top 10 right"
            className="p-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800 hover:border-amber-400/60 text-zinc-300 hover:text-white transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={rowRef}
        className="flex gap-6 overflow-x-auto pb-3 scrollbar-none scroll-smooth snap-x"
      >
        {items.map((item, idx) => (
          <button
            key={item.id}
            onClick={() => onSelectItem(item)}
            className="group snap-start relative flex-shrink-0 flex items-end text-left focus:outline-none transition-transform duration-300 hover:-translate-y-1"
          >
            <span
              className="text-[110px] sm:text-[130px] font-black leading-none select-none -mr-4 z-0 text-zinc-950 transition-transform duration-300 group-hover:scale-105"
              style={{ WebkitTextStroke: "2px #52525b" }}
            >
              {item.top_ten_rank ?? idx + 1}
            </span>

            <div className="relative z-10 w-36 sm:w-40 space-y-2">
              <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 group-hover:border-amber-400/70 transition">
                <img
                  src={item.poster_url}
                  alt={item.title}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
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
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}