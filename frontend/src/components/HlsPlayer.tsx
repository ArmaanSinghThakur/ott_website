"use client";

import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";

interface HlsPlayerProps {
  src: string;
  mediaId: string;
  episodeId?: string | null;
  profileId: string;
  apiBase: string;
}

export default function HlsPlayer({
  src,
  mediaId,
  episodeId = null,
  profileId,
  apiBase,
}: HlsPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [levels, setLevels] = useState<{ index: number; height: number }[]>([]);
  const [currentLevel, setCurrentLevel] = useState<number>(-1);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    if (Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        setLevels(data.levels.map((l, index) => ({ index, height: l.height })));
        video.play().catch(() => {});
      });

      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      video.play().catch(() => {});
    }
  }, [src]);

  useEffect(() => {
    const timer = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused || !video.duration) return;
      fetch(`${apiBase}/api/v1/playback/heartbeat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile_id: profileId,
          media_id: mediaId,
          episode_id: episodeId,
          position_seconds: Math.floor(video.currentTime),
          duration_seconds: Math.floor(video.duration),
        }),
      }).catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [apiBase, mediaId, episodeId, profileId]);

  return (
    <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden group border border-zinc-800">
      <video
        ref={videoRef}
        controls
        playsInline
        className="w-full h-full object-contain"
      />
      {levels.length > 0 && (
        <div className="absolute top-3 right-3 opacity-0 group-hover:opacity-100 transition-opacity bg-zinc-950/90 border border-zinc-700 rounded-lg px-2.5 py-1 text-xs text-zinc-100">
          <span className="text-zinc-400 mr-1.5">Quality:</span>
          <select
            value={currentLevel}
            onChange={(e) => {
              const lvl = Number(e.target.value);
              setCurrentLevel(lvl);
              if (hlsRef.current) hlsRef.current.currentLevel = lvl;
            }}
            className="bg-transparent focus:outline-none cursor-pointer"
          >
            <option value={-1} className="bg-zinc-900">
              Auto
            </option>
            {levels.map((l) => (
              <option key={l.index} value={l.index} className="bg-zinc-900">
                {l.height}p
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}