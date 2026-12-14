"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X, Plus, Check, Star, Play, RefreshCw } from "lucide-react";
import Navbar, { NavTab } from "@/components/Navbar";
import HeroSpotlight from "@/components/HeroSpotlight";
import ProviderBar from "@/components/ProviderBar";
import ProviderChannelsSection from "@/components/ProviderChannelsSection";
import TopTenRow from "@/components/TopTenRow";
import PosterSwimlane from "@/components/PosterSwimlane";
import HlsPlayer from "@/components/HlsPlayer";
import HumanVerificationGate from "@/components/HumanVerificationGate";
import {
  Episode,
  HomeCatalogResponse,
  MediaDetail,
  MediaItem,
} from "@/types/ott";

const API_BASE = "";
const DEMO_PROFILE_ID = "22222222-2222-2222-2222-222222222222";

export default function CinejoyApp() {
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);

  const [homeData, setHomeData] = useState<HomeCatalogResponse | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [gridItems, setGridItems] = useState<MediaItem[]>([]);
  const [watchlist, setWatchlist] = useState<MediaItem[]>([]);

  const [activeDetail, setActiveDetail] = useState<MediaDetail | null>(null);
  const [activeEpisode, setActiveEpisode] = useState<Episode | null>(null);
  const [isHumanVerified, setIsHumanVerified] = useState<boolean>(false);
  const [signedStreamUrl, setSignedStreamUrl] = useState<string>("");
  const [uploadingVideo, setUploadingVideo] = useState(false);

  const fetchHomeCatalog = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/catalog/home`);
      if (!res.ok) throw new Error(`Backend returned HTTP ${res.status}`);
      const data: HomeCatalogResponse = await res.json();
      setHomeData(data);
      setApiError(null);
    } catch (err) {
      console.error(err);
      setApiError("Unable to load catalog from backend.");
    }
  };

  const authorizeAndPlay = useCallback(
    async (detail: MediaDetail, episode: Episode | null) => {
      const targetStream = episode ? episode.stream_url : detail.stream_url;
      const authRes = await fetch(
        `${API_BASE}/api/v1/playback/authorize/${detail.id}?stream_url=${encodeURIComponent(
          targetStream
        )}`,
        { method: "POST" }
      );
      if (!authRes.ok) return;
      const authData = await authRes.json();
      setSignedStreamUrl(authData.stream_url);
    },
    []
  );

  const openTheaterBySlug = useCallback(
    async (slug: string, forceVerified = false) => {
      const detailRes = await fetch(`${API_BASE}/api/v1/media/${slug}`);
      if (!detailRes.ok) return;
      const detail: MediaDetail = await detailRes.json();
      const firstEp = detail.seasons?.[0]?.episodes?.[0] ?? null;

      setActiveDetail(detail);
      setActiveEpisode(firstEp);
      setSignedStreamUrl("");

      const alreadyVerified =
        forceVerified ||
        (typeof window !== "undefined" &&
          sessionStorage.getItem(`cinejoy_verified_${detail.slug}`) === "1");

      if (alreadyVerified) {
        setIsHumanVerified(true);
        await authorizeAndPlay(detail, firstEp);
      } else {
        setIsHumanVerified(false);
      }
    },
    [authorizeAndPlay]
  );

  useEffect(() => {
    fetchHomeCatalog();

    fetch(`${API_BASE}/api/v1/watchlist/${DEMO_PROFILE_ID}`)
      .then(async (r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setWatchlist(Array.isArray(d?.items) ? d.items : []))
      .catch(console.error);

    // Handle return redirect from /verify?slug=...
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const verifiedSlug = params.get("verified_slug");
      if (
        verifiedSlug &&
        sessionStorage.getItem(`cinejoy_verified_${verifiedSlug}`) === "1"
      ) {
        router.replace("/");
        openTheaterBySlug(verifiedSlug, true);
      }
    }
  }, [openTheaterBySlug, router]);

  useEffect(() => {
    if (activeTab === "mylist") {
      setGridItems(watchlist);
      return;
    }
    if (activeTab === "home" && !searchQuery) return;

    const params = new URLSearchParams();
    if (activeTab === "movie" || activeTab === "show") {
      params.set("category", activeTab);
    }
    if (selectedProvider) params.set("provider", selectedProvider);
    if (searchQuery.trim()) params.set("q", searchQuery.trim());

    const timer = setTimeout(() => {
      fetch(`${API_BASE}/api/v1/catalog/browse?${params.toString()}`)
        .then(async (r) => (r.ok ? r.json() : { items: [] }))
        .then((d) => setGridItems(Array.isArray(d?.items) ? d.items : []))
        .catch(console.error);
    }, 200);

    return () => clearTimeout(timer);
  }, [activeTab, searchQuery, selectedProvider, watchlist]);

  const syncCinejoySlides = async () => {
    setSyncing(true);
    setSyncStatus(null);
    try {
      const res = await fetch(`${API_BASE}/api/v1/admin/sync/cinejoy`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(`Sync failed with HTTP ${res.status}`);
      const result = await res.json();
      await fetchHomeCatalog();
      setSyncStatus(
        `Synced ${result.synced_count} titles: Top 10 Movies in wheel & rest across sections.`
      );
      setTimeout(() => setSyncStatus(null), 5000);
    } catch (err) {
      console.error(err);
      setApiError("Failed to sync catalog.");
    } finally {
      setSyncing(false);
    }
  };

  const openTitleTheater = async (item: MediaItem) => {
    await openTheaterBySlug(item.slug, false);
  };

  const handleHumanVerified = useCallback(async () => {
    if (!activeDetail) return;
    if (typeof window !== "undefined") {
      sessionStorage.setItem(`cinejoy_verified_${activeDetail.slug}`, "1");
    }
    setIsHumanVerified(true);
    await authorizeAndPlay(activeDetail, activeEpisode);
  }, [activeDetail, activeEpisode, authorizeAndPlay]);

  const handleRedirectAway = useCallback(() => {
    setActiveDetail(null);
    setSignedStreamUrl("");
    setIsHumanVerified(false);
    router.push("/");
  }, [router]);

  const switchEpisode = async (ep: Episode) => {
    if (!activeDetail) return;
    setActiveEpisode(ep);
    if (isHumanVerified) {
      await authorizeAndPlay(activeDetail, ep);
    }
  };

  const toggleWatchlist = async (item: MediaItem) => {
    const res = await fetch(`${API_BASE}/api/v1/watchlist/toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profile_id: DEMO_PROFILE_ID,
        media_id: item.id,
      }),
    });
    if (!res.ok) return;
    const { saved } = await res.json();
    setWatchlist((prev) =>
      saved
        ? [item, ...prev.filter((i) => i.id !== item.id)]
        : prev.filter((i) => i.id !== item.id)
    );
  };

  const handleVideoFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !activeDetail) return;
    setUploadingVideo(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(
        `${API_BASE}/api/v1/admin/attach-video/${activeDetail.id}`,
        { method: "POST", body: formData }
      );
      if (!res.ok) throw new Error("Upload failed");
      setSyncStatus(
        `Uploaded "${file.name}" for ${activeDetail.title}. FFmpeg worker is transcoding to HLS.`
      );
    } catch (err) {
      console.error(err);
      setApiError("Video upload failed.");
    } finally {
      setUploadingVideo(false);
      e.target.value = "";
    }
  };

  const isSaved = (id: string) => watchlist.some((w) => w.id === id);

  const featuredSlides = Array.isArray(homeData?.featured_slides)
    ? homeData.featured_slides
    : homeData?.featured
    ? [homeData.featured]
    : [];
  const providers = Array.isArray(homeData?.providers) ? homeData.providers : [];
  const providerHubs = Array.isArray(homeData?.provider_hubs)
    ? homeData.provider_hubs
    : [];
  const topTen = Array.isArray(homeData?.top_ten) ? homeData.top_ten : [];
  const swimlanes = Array.isArray(homeData?.swimlanes) ? homeData.swimlanes : [];
  const seasonEpisodes = activeDetail?.seasons?.[0]?.episodes ?? [];

  const isHomeUnfiltered =
    activeTab === "home" && !searchQuery.trim() && !selectedProvider;
  const isProviderHubView =
    activeTab === "home" && !searchQuery.trim() && Boolean(selectedProvider);

  return (
    <div className="min-h-screen pb-24">
      <Navbar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setSelectedProvider(null);
          setActiveTab(tab);
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        watchlistCount={watchlist.length}
      />

      {/* Status & Sync Bar */}
      <div className="max-w-[1440px] mx-auto px-4 md:px-10 pt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[240px]">
          {apiError && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {apiError}
            </div>
          )}
          {!apiError && syncStatus && (
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
              {syncStatus}
            </div>
          )}
        </div>

        <button
          onClick={syncCinejoySlides}
          disabled={syncing}
          className="ml-auto inline-flex items-center gap-2 px-4 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/40 hover:bg-amber-500/25 disabled:opacity-50 text-amber-300 text-xs font-semibold transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing Catalog..." : "Sync Catalog"}
        </button>
      </div>

      {/* Top 10 Movies Rotating Wheel Spotlight */}
      {isHomeUnfiltered && featuredSlides.length > 0 && (
        <div className="mt-3">
          <HeroSpotlight
            items={featuredSlides}
            isSaved={isSaved}
            onPlay={openTitleTheater}
            onToggleWatchlist={toggleWatchlist}
          />
        </div>
      )}

      <main className="max-w-[1440px] mx-auto px-4 md:px-10 space-y-10 mt-6">
        {providers.length > 0 && activeTab !== "mylist" && (
          <ProviderBar
            providers={providers}
            providerHubs={providerHubs}
            selectedProvider={selectedProvider}
            onSelectProvider={setSelectedProvider}
          />
        )}

        {isProviderHubView ? (
          <ProviderChannelsSection
            hubs={providerHubs}
            selectedProvider={selectedProvider}
            onSelectProvider={setSelectedProvider}
            onSelectItem={openTitleTheater}
          />
        ) : !isHomeUnfiltered ? (
          <section className="space-y-4">
            <h2 className="text-xl font-bold text-white">
              {searchQuery
                ? `Search results for "${searchQuery}"`
                : selectedProvider
                ? `Streaming on ${selectedProvider}`
                : activeTab === "movie"
                ? "Movies"
                : activeTab === "show"
                ? "TV Shows"
                : "My List"}
            </h2>

            {gridItems.length === 0 ? (
              <p className="text-sm text-zinc-400 py-12">
                No titles found in this view.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-5">
                {gridItems.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => openTitleTheater(item)}
                    className="group text-left space-y-2 focus:outline-none"
                  >
                    <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 group-hover:border-amber-400/70 transition">
                      <img
                        src={item.poster_url}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <div className="w-11 h-11 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center">
                          <Play className="w-5 h-5 fill-zinc-950 ml-0.5" />
                        </div>
                      </div>
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100 truncate group-hover:text-amber-400">
                        {item.title}
                      </h3>
                      <div className="flex items-center justify-between text-xs text-zinc-400">
                        <span>{item.release_year}</span>
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <Star className="w-3 h-3 fill-amber-400" />
                          {Number(item.rating).toFixed(1)}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {topTen.length > 0 && (
              <TopTenRow items={topTen} onSelectItem={openTitleTheater} />
            )}

            {swimlanes.map((lane, idx) => (
              <PosterSwimlane
                key={lane.id}
                title={lane.title}
                items={Array.isArray(lane.items) ? lane.items : []}
                onSelectItem={openTitleTheater}
                autoGlideDelayMs={4200 + idx * 900}
              />
            ))}

            <ProviderChannelsSection
              hubs={providerHubs}
              selectedProvider={null}
              onSelectProvider={setSelectedProvider}
              onSelectItem={openTitleTheater}
            />
          </>
        )}
      </main>

      {/* Watch Theatre Modal with Human Verification Gate */}
      {activeDetail && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md overflow-y-auto p-4 md:p-8">
          <div className="max-w-5xl mx-auto bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                <span>{activeDetail.title}</span>
                {activeEpisode && (
                  <span className="text-amber-400">
                    • S1:E{activeEpisode.episode_number} {activeEpisode.title}
                  </span>
                )}
              </div>
              <button
                onClick={() => {
                  setActiveDetail(null);
                  setSignedStreamUrl("");
                  setIsHumanVerified(false);
                }}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-6">
              {!isHumanVerified ? (
                <HumanVerificationGate
                  title={activeDetail.title}
                  slug={activeDetail.slug}
                  onVerified={handleHumanVerified}
                  onRedirectAway={handleRedirectAway}
                />
              ) : (
                signedStreamUrl && (
                  <HlsPlayer
                    src={signedStreamUrl}
                    mediaId={activeDetail.id}
                    episodeId={activeEpisode?.id ?? null}
                    profileId={DEMO_PROFILE_ID}
                    apiBase={API_BASE}
                  />
                )
              )}

              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-2 max-w-3xl">
                  <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 font-semibold">
                      {activeDetail.provider}
                    </span>
                    <span>{activeDetail.release_year}</span>
                    <span>•</span>
                    <span>★ {Number(activeDetail.rating).toFixed(1)}</span>
                    <span>•</span>
                    <span>{(activeDetail.genres ?? []).join(", ")}</span>
                  </div>
                  <h2 className="text-2xl font-bold text-white">
                    {activeDetail.title}
                  </h2>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    {activeDetail.synopsis}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 self-start">
                  <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-bold transition">
                    <span>
                      {uploadingVideo ? "Uploading MP4..." : "Upload Movie (.mp4)"}
                    </span>
                    <input
                      type="file"
                      accept="video/mp4,video/x-matroska"
                      onChange={handleVideoFileUpload}
                      disabled={uploadingVideo}
                      className="hidden"
                    />
                  </label>

                  <button
                    onClick={() => toggleWatchlist(activeDetail)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-amber-400 text-sm font-semibold"
                  >
                    {isSaved(activeDetail.id) ? (
                      <>
                        <Check className="w-4 h-4 text-amber-400" /> Saved in My
                        List
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" /> Add to My List
                      </>
                    )}
                  </button>
                </div>
              </div>

              {seasonEpisodes.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-zinc-800">
                  <h3 className="text-base font-bold text-white">
                    Season 1 Episodes
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {seasonEpisodes.map((ep) => {
                      const active = activeEpisode?.id === ep.id;
                      return (
                        <button
                          key={ep.id}
                          onClick={() => switchEpisode(ep)}
                          className={`p-3.5 rounded-xl border text-left transition flex items-center justify-between ${
                            active
                              ? "bg-amber-500/15 border-amber-400 text-white"
                              : "bg-zinc-900/80 border-zinc-800 hover:border-zinc-700 text-zinc-300"
                          }`}
                        >
                          <div>
                            <div className="text-xs text-zinc-400">
                              Episode {ep.episode_number}
                            </div>
                            <div className="text-sm font-semibold mt-0.5">
                              {ep.title}
                            </div>
                          </div>
                          <span className="text-xs text-zinc-500">
                            {ep.duration_minutes}m
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}