export interface MediaItem {
  id: string;
  slug: string;
  title: string;
  synopsis: string;
  category: "movie" | "show";
  release_year: number;
  rating: number;
  genres: string[];
  provider: string;
  poster_url: string;
  backdrop_url: string;
  stream_url: string;
  is_featured: boolean;
  top_ten_rank?: number | null;
  collection_tag?: string | null;
  collections?: string[];
}

export interface Episode {
  id: string;
  episode_number: number;
  title: string;
  duration_minutes: number;
  stream_url: string;
}

export interface Season {
  season_number: number;
  episodes: Episode[];
}

export interface MediaDetail extends MediaItem {
  seasons: Season[];
}

export interface SwimlaneData {
  id: string;
  title: string;
  items: MediaItem[];
}

export interface ProviderHub {
  provider: string;
  total_count: number;
  movie_count: number;
  series_count: number;
  movies: MediaItem[];
  series: MediaItem[];
}

export interface HomeCatalogResponse {
  featured: MediaItem | null;
  featured_slides: MediaItem[];
  providers: string[];
  provider_hubs: ProviderHub[];
  top_ten: MediaItem[];
  swimlanes: SwimlaneData[];
}