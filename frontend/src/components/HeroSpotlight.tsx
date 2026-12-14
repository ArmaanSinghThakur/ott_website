"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Play,
  Plus,
  Check,
  Star,
  ChevronUp,
  ChevronDown,
  Trophy,
} from "lucide-react";
import { MediaItem } from "@/types/ott";

interface HeroSpotlightProps {
  items: MediaItem[];
  isSaved: (id: string) => boolean;
  onPlay: (item: MediaItem) => void;
  onToggleWatchlist: (item: MediaItem) => void;
}

const WHEEL_RADIUS = 315;
const ANGLE_STEP_DEG = 25;

export default function HeroSpotlight({
  items,
  isSaved,
  onPlay,
  onToggleWatchlist,
}: HeroSpotlightProps) {
  const topMovies = useMemo(() => items.slice(0, 10), [items]);
  const [wheelStep, setWheelStep] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  const wheelStageRef = useRef<HTMLDivElement | null>(null);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const didDrag = useRef(false);
  const wheelCooldown = useRef(0);

  const count = topMovies.length;
  const activeIndex = count > 0 ? ((wheelStep % count) + count) % count : 0;

  const stepWheel = useCallback((delta: number) => {
    setWheelStep((prev) => prev + delta);
  }, []);

  const spinToIndex = useCallback(
    (targetIdx: number) => {
      if (count <= 1) return;
      const currentIdx = ((wheelStep % count) + count) % count;
      let diff = targetIdx - currentIdx;
      if (diff > count / 2) diff -= count;
      if (diff < -count / 2) diff += count;
      if (diff !== 0) {
        setWheelStep((prev) => prev + diff);
      }
    },
    [count, wheelStep]
  );

  // Auto-rotate wheel every 5 seconds
  useEffect(() => {
    if (count <= 1 || isPaused) return;
    const timer = setInterval(() => {
      stepWheel(1);
    }, 5000);
    return () => clearInterval(timer);
  }, [count, isPaused, stepWheel]);

  // Spin wheel with mouse scroll over the right-side orbital stage
  useEffect(() => {
    const stage = wheelStageRef.current;
    if (!stage || count <= 1) return;

    const handleWheel = (e: WheelEvent) => {
      const dominantDelta =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(dominantDelta) < 8) return;

      e.preventDefault();
      const now = Date.now();
      if (now - wheelCooldown.current < 160) return;
      wheelCooldown.current = now;

      stepWheel(dominantDelta > 0 ? 1 : -1);
    };

    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, [count, stepWheel]);

  const wheelSlots = useMemo(() => {
    if (count === 0) return [];
    const offsets =
      count === 1
        ? [0]
        : count === 2
        ? [0, 1]
        : count === 3
        ? [-1, 0, 1]
        : count === 4
        ? [-1, 0, 1, 2]
        : count === 5
        ? [-2, -1, 0, 1, 2]
        : count === 6
        ? [-2, -1, 0, 1, 2, 3]
        : [-3, -2, -1, 0, 1, 2, 3];

    return offsets.map((offset) => {
      const idx = (((activeIndex + offset) % count) + count) % count;
      return { slide: topMovies[idx], idx, offset };
    });
  }, [topMovies, activeIndex, count]);

  if (!count) return null;

  const current = topMovies[activeIndex];
  const saved = isSaved(current.id);
  const ringRotationDeg = wheelStep * -ANGLE_STEP_DEG;

  const handlePointerDown = (e: React.PointerEvent) => {
    dragOrigin.current = { x: e.clientX, y: e.clientY };
    didDrag.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragOrigin.current) return;
    const dx = e.clientX - dragOrigin.current.x;
    const dy = e.clientY - dragOrigin.current.y;
    if (Math.hypot(dx, dy) > 8) {
      didDrag.current = true;
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!dragOrigin.current) return;
    const dx = e.clientX - dragOrigin.current.x;
    const dy = e.clientY - dragOrigin.current.y;
    dragOrigin.current = null;

    if (count <= 1) return;
    if (Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) >= 35) {
      stepWheel(dy < 0 ? 1 : -1);
    } else if (Math.abs(dx) >= 35) {
      stepWheel(dx < 0 ? 1 : -1);
    }
  };

  return (
    <section
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="relative w-full min-h-[590px] lg:min-h-[650px] overflow-hidden select-none border-b border-white/5"
    >
      {/* Ambient Crossfading Backdrop */}
      <div
        key={`bg-${current.id}`}
        className="absolute inset-0 transition-opacity duration-1000 ease-out opacity-40 z-0"
      >
        <img
          src={current.backdrop_url || current.poster_url}
          alt={current.title}
          className="w-full h-full object-cover object-center blur-[3px] scale-105"
        />
      </div>

      {/* Cinema Vignettes */}
      <div className="absolute inset-0 bg-gradient-to-r from-zinc-950 via-zinc-950/90 to-zinc-950/65 z-10" />
      <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-transparent to-zinc-950/75 z-10" />

      {/* Main Split Container */}
      <div className="relative z-20 max-w-[1440px] mx-auto px-4 md:px-10 py-10 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center">
        {/* LEFT COLUMN (Cols 1-4): Top 10 Movies Interactive Menu */}
        <div className="lg:col-span-4 order-2 lg:order-1 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-400 pb-2 border-b border-white/10">
            <span className="inline-flex items-center gap-1.5 text-amber-400">
              <Trophy className="w-3.5 h-3.5" />
              Top 10 Movies
            </span>
            <span>
              #{activeIndex + 1} of {count}
            </span>
          </div>

          <div className="divide-y divide-white/5">
            {topMovies.map((slide, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={slide.id}
                  onMouseEnter={() => spinToIndex(idx)}
                  onClick={() => spinToIndex(idx)}
                  className={`group relative w-full text-left py-2.5 px-2 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] flex items-center justify-between gap-3 ${
                    isActive
                      ? "opacity-100 translate-x-1.5 bg-white/[0.04] rounded-lg"
                      : "opacity-45 hover:opacity-85 translate-x-0"
                  }`}
                >
                  <div className="flex items-baseline gap-2.5 min-w-0">
                    <span
                      className={`font-mono text-xs font-bold flex-shrink-0 transition-colors ${
                        isActive ? "text-amber-400" : "text-zinc-500"
                      }`}
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span
                      className={`truncate text-sm font-bold tracking-tight transition-colors ${
                        isActive ? "text-white" : "text-zinc-300"
                      }`}
                    >
                      {slide.title}
                    </span>
                  </div>

                  <span className="text-[11px] font-medium text-zinc-400 flex-shrink-0">
                    {slide.release_year}
                  </span>

                  {/* Active Auto-Advance Timer Line */}
                  {isActive && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/10 overflow-hidden rounded-full">
                      <span
                        key={`${slide.id}-${isPaused ? "paused" : "running"}`}
                        style={{
                          animationPlayState: isPaused ? "paused" : "running",
                        }}
                        className="block h-full w-full bg-amber-400 animate-tricks-progress"
                      />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* CENTER COLUMN (Cols 5-8): Masked Stagger-Reveal Title Info */}
        <div
          key={current.id}
          className="lg:col-span-4 order-3 lg:order-2 space-y-4"
        >
          <div className="overflow-hidden">
            <div
              style={{ animationDelay: "0ms" }}
              className="animate-tricks-reveal flex flex-wrap items-center gap-2 text-xs text-zinc-300 font-medium"
            >
              <span className="px-2.5 py-0.5 rounded bg-amber-500 text-zinc-950 font-extrabold uppercase tracking-wider">
                Top #{activeIndex + 1} Movie
              </span>
              <span className="px-2 py-0.5 rounded bg-zinc-900 border border-white/10 text-zinc-200 font-semibold">
                {current.provider}
              </span>
              <span className="inline-flex items-center gap-1 text-amber-400 font-bold">
                <Star className="w-3.5 h-3.5 fill-amber-400" />
                {Number(current.rating).toFixed(1)}
              </span>
              <span>•</span>
              <span>{current.release_year}</span>
            </div>
          </div>

          <div className="overflow-hidden">
            <h1
              style={{ animationDelay: "75ms" }}
              className="animate-tricks-reveal text-3xl sm:text-4xl xl:text-5xl font-black tracking-tight text-white leading-[1.08]"
            >
              {current.title}
            </h1>
          </div>

          <div className="overflow-hidden">
            <p
              style={{ animationDelay: "150ms" }}
              className="animate-tricks-reveal text-sm text-zinc-300 line-clamp-3 leading-relaxed"
            >
              {current.synopsis}
            </p>
          </div>

          <div className="overflow-hidden pt-1">
            <div
              style={{ animationDelay: "225ms" }}
              className="animate-tricks-reveal flex flex-wrap items-center gap-3"
            >
              <button
                onClick={() => onPlay(current)}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-extrabold text-sm transition shadow-lg shadow-amber-500/20"
              >
                <Play className="w-4 h-4 fill-zinc-950" />
                Watch Now
              </button>

              <button
                onClick={() => onToggleWatchlist(current)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 text-white font-semibold text-sm backdrop-blur-md transition"
              >
                {saved ? (
                  <Check className="w-4 h-4 text-amber-400" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                {saved ? "In My List" : "My List"}
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (Cols 9-12): Rotating Orbital Poster Wheel */}
        <div
          ref={wheelStageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="lg:col-span-4 order-1 lg:order-3 relative flex items-center justify-center min-h-[430px] sm:min-h-[500px] lg:min-h-[560px] touch-none"
        >
          {/* Rotating Mechanical Dial / Wheel Ring Behind Cards */}
          <div
            style={{
              transform: `translate3d(175px, 0, 0) rotate(${ringRotationDeg}deg)`,
            }}
            className="pointer-events-none absolute w-[480px] h-[480px] sm:w-[540px] sm:h-[540px] rounded-full border border-amber-400/20 transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] flex items-center justify-center"
          >
            <div className="w-[380px] h-[380px] rounded-full border border-dashed border-white/10" />
            {Array.from({ length: 12 }).map((_, spokeIdx) => (
              <span
                key={spokeIdx}
                style={{
                  transform: `rotate(${spokeIdx * 30}deg) translateX(236px)`,
                }}
                className="absolute w-3 h-[2px] bg-amber-400/45 rounded-full"
              />
            ))}
          </div>

          {/* Circular Arc of Rotating Top 10 Movie Cards */}
          <div className="relative w-[190px] sm:w-[225px] xl:w-[245px] aspect-[2/3] -translate-x-5 sm:-translate-x-4">
            {wheelSlots.map(({ slide, idx, offset }) => {
              const absOffset = Math.abs(offset);
              const rad = (offset * ANGLE_STEP_DEG * Math.PI) / 180;

              const x = Math.round(WHEEL_RADIUS * (1 - Math.cos(rad)));
              const y = Math.round(WHEEL_RADIUS * Math.sin(rad));
              const rotateZ = offset * 20;
              const scale = Math.max(0.55, 1 - absOffset * 0.13);
              const opacity =
                absOffset === 0
                  ? 1
                  : absOffset === 1
                  ? 0.85
                  : absOffset === 2
                  ? 0.52
                  : 0.14;
              const zIndex = 40 - absOffset * 10;

              return (
                <div
                  key={slide.id}
                  onClick={() => {
                    if (didDrag.current) return;
                    if (offset === 0) onPlay(slide);
                    else stepWheel(offset);
                  }}
                  style={{
                    transform: `translate3d(${x}px, ${y}px, 0) rotate(${rotateZ}deg) scale(${scale})`,
                    opacity,
                    zIndex,
                  }}
                  className={`group absolute inset-0 rounded-2xl overflow-hidden bg-zinc-900 border transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
                    offset === 0
                      ? "border-amber-400/70 shadow-2xl shadow-black/90 ring-2 ring-amber-400/30 cursor-pointer"
                      : "border-white/15 cursor-pointer hover:border-amber-400/50"
                  }`}
                >
                  <img
                    src={slide.poster_url || slide.backdrop_url}
                    alt={slide.title}
                    draggable={false}
                    className="w-full h-full object-cover transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-105"
                  />

                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />

                  <span className="absolute top-3 left-3 px-2 py-0.5 rounded-md bg-amber-400 text-zinc-950 font-black text-xs shadow">
                    #{idx + 1}
                  </span>

                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs">
                    <span className="px-2 py-0.5 rounded bg-black/75 backdrop-blur-md text-amber-400 font-bold border border-white/10">
                      ★ {Number(slide.rating).toFixed(1)}
                    </span>
                    {offset === 0 && (
                      <span className="w-9 h-9 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center shadow-md group-hover:scale-110 transition-transform">
                        <Play className="w-4 h-4 fill-zinc-950 ml-0.5" />
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Vertical Wheel Rotation Controls */}
          {count > 1 && (
            <div className="absolute right-1 sm:right-2 top-1/2 -translate-y-1/2 z-50 flex flex-col items-center gap-2 bg-zinc-950/80 backdrop-blur-md p-1.5 rounded-full border border-white/10">
              <button
                onClick={() => stepWheel(-1)}
                aria-label="Spin wheel up"
                className="p-2 rounded-full bg-zinc-900 hover:bg-amber-400 text-zinc-200 hover:text-zinc-950 transition"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <span className="text-[10px] font-mono text-amber-400 font-bold py-0.5">
                {String(activeIndex + 1).padStart(2, "0")}
              </span>
              <button
                onClick={() => stepWheel(1)}
                aria-label="Spin wheel down"
                className="p-2 rounded-full bg-zinc-900 hover:bg-amber-400 text-zinc-200 hover:text-zinc-950 transition"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}