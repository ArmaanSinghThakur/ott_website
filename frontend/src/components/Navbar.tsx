"use client";

import React from "react";
import { Search, Bookmark, Film, Tv, Home } from "lucide-react";

export type NavTab = "home" | "movie" | "show" | "mylist";

interface NavbarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  watchlistCount: number;
}

export default function Navbar({
  activeTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  watchlistCount,
}: NavbarProps) {
  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: "home", label: "Home", icon: <Home className="w-4 h-4" /> },
    { id: "movie", label: "Movies", icon: <Film className="w-4 h-4" /> },
    { id: "show", label: "Shows", icon: <Tv className="w-4 h-4" /> },
    { id: "mylist", label: "My List", icon: <Bookmark className="w-4 h-4" /> },
  ];

  return (
    <>
      <header className="sticky top-0 z-40 bg-zinc-950/85 backdrop-blur-xl border-b border-white/5">
        <div className="max-w-[1440px] mx-auto px-4 md:px-10 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-8">
            <button
              onClick={() => {
                onSearchChange("");
                onSelectTab("home");
              }}
              className="text-2xl font-black tracking-tight bg-gradient-to-r from-amber-400 via-orange-400 to-rose-500 bg-clip-text text-transparent"
            >
              Cinejoy
            </button>

            <nav className="hidden md:flex items-center gap-6">
              {navItems.map((item) => {
                const active = activeTab === item.id && !searchQuery;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      onSearchChange("");
                      onSelectTab(item.id);
                    }}
                    className={`text-sm font-medium transition-colors flex items-center gap-1.5 ${
                      active
                        ? "text-white font-semibold"
                        : "text-zinc-400 hover:text-zinc-100"
                    }`}
                  >
                    {item.label}
                    {item.id === "mylist" && watchlistCount > 0 && (
                      <span className="px-1.5 py-0.2 text-[11px] rounded-full bg-amber-500/20 text-amber-400">
                        {watchlistCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="relative w-full max-w-xs sm:max-w-sm">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search movies, shows, providers..."
              className="w-full bg-zinc-900/90 border border-zinc-800 focus:border-amber-500/70 rounded-full pl-10 pr-4 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition"
            />
          </div>
        </div>
      </header>

      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-zinc-950/95 backdrop-blur-xl border-t border-white/10 flex justify-around py-2">
        {navItems.map((item) => {
          const active = activeTab === item.id && !searchQuery;
          return (
            <button
              key={item.id}
              onClick={() => {
                onSearchChange("");
                onSelectTab(item.id);
              }}
              className={`flex flex-col items-center gap-1 text-[11px] ${
                active ? "text-amber-400 font-semibold" : "text-zinc-400"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}