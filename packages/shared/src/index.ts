export type StreamPhase =
  'idle' | 'probing' | 'preparing' | 'live' | 'reconnecting' | 'stopping' | 'error';
import type { BufferMode, BufferSetting } from './playback-buffer.js';
export type { BufferMode, BufferPlan, BufferSetting } from './playback-buffer.js';
export type SourceMode = 'auto' | 'live' | 'vod';
export type Encoder = 'auto' | 'libx264' | 'h264_nvenc' | 'h264_qsv' | 'h264_amf';
export type Category = 'tv' | 'series' | 'movies';
export type CatalogSort = 'name-asc' | 'name-desc' | 'source' | 'recent' | 'year';
export const CATEGORY_LABELS: Record<Category, string> = {
  tv: 'TV',
  series: 'Series',
  movies: 'Películas',
};

export interface Channel {
  id: string;
  name: string;
  group: string;
  favorite: boolean;
  kind: SourceMode;
  category?: Category;
  logo?: string | null;
  /** A picture found on the Internet for a title whose list brings none. */
  poster?: string | null;
  /** True when one was already looked for and there is none to be had. */
  noPicture?: boolean;
  seriesId?: string | null;
  seriesName?: string | null;
  season?: number | null;
  episode?: number | null;
  episodeTitle?: string | null;
  year?: number | null;
  catchup?: { channelId: string; start: number; end: number; timezone: string };
}
export interface CatchupChannel extends Channel {
  days: number;
}
export interface CatchupProgramme extends Channel {
  catchup: NonNullable<Channel['catchup']>;
  description: string;
}
export interface CatchupGuide {
  channel: CatchupChannel;
  programmes: CatchupProgramme[];
  timezone: string;
  now: number;
}
export interface PrivateChannel extends Channel {
  url: string;
  userAgent?: string;
  referer?: string;
}
export interface Group {
  name: string;
  count: number;
  category?: Category;
}
export interface CatalogStats {
  total: number;
  groups: number;
  favorites: number;
  importedAt: string | null;
  source: string | null;
  invalid: number;
  categories: Record<Category, number>;
  episodes: number;
}
export interface CatalogPage {
  items: Channel[];
  total: number;
  page: number;
  pages: number;
}
export interface SeriesCard {
  itemType: 'series';
  id: string;
  favorite: boolean;
  name: string;
  group: string;
  category: 'series';
  logo: string | null;
  /** The provider's own poster, when the server already has it: the picture it ends up with. */
  poster?: string | null;
  /** True when one was already looked for and there is none to be had. */
  noPicture?: boolean;
  year: number | null;
  episodeCount: number;
  seasonCount: number;
}
export type LibraryItem = (Channel & { itemType: 'channel' }) | SeriesCard;
export interface LibraryPage {
  localSearch?: { direct: number; related: number; terms: string[] };
  items: LibraryItem[];
  total: number;
  page: number;
  pages: number;
  globalSearch: boolean;
}
export interface Season {
  number: number;
  count: number;
}
export interface SeriesDetail extends SeriesCard {
  seasons: Season[];
}
/** What the provider says about one film or series; whatever it does not say is empty. */
export interface TitleDetails {
  plot: string;
  genres: string[];
  cast: string[];
  director: string;
  year: string;
  minutes: number;
  rating: string | null;
  poster: string | null;
  backdrop: string | null;
}
/** Where an update of the installed Localcast stands. It is only looked for once, on start-up. */
export type UpdatePhase =
  | 'disabled'
  | 'checking'
  | 'current'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error';
export interface UpdateState {
  phase: UpdatePhase;
  /** The version running now. */
  current: string;
  /** The newest published version, when it is newer than the one running. */
  latest: string | null;
  notes: string;
  /** Percentage of the download, 0 to 100. */
  progress: number;
  error: string;
  /** The start-up check has finished, whatever it found. */
  checked: boolean;
}
export interface NetworkOption {
  name: string;
  address: string;
  netmask: string;
  cidr: string;
}
export interface Settings {
  managementLan?: boolean;
  hideAdult: boolean;
  networkAddress: string;
  encoder: Encoder;
  maxHeight: number;
  sourceMode: SourceMode;
  preset: 'balanced' | 'quality';
  /** How much margin the players keep against a bad connection. */
  bufferMode: BufferMode;
}
export interface Variant {
  name: string;
  width: number;
  height: number;
  bitrate: number;
}
export interface StreamState {
  phase: StreamPhase;
  generation: string | null;
  channel: Channel | null;
  variants: Variant[];
  startedAt: string | null;
  message: string;
  encoder: string | null;
  speed: number | null;
  /** Emitir: for 45 s or more the encoder has not kept real time, so every device waits. */
  behind?: boolean;
  playback: PlaybackState | null;
  /** The margins the players use for this broadcast; absent in an older server. */
  buffer?: BufferSetting;
}
export interface MediaTrack {
  index: number;
  label: string;
  language: string;
  codec: string;
  default: boolean;
  supported: boolean;
  bitmap?: boolean;
}
export interface PlaybackState {
  compatible?: boolean;
  /** Ver yo: set when the video is converted below the source's own height. */
  maxHeight?: number;
  duration: number | null;
  position: number;
  offset: number;
  seekable: boolean;
  audioTracks: MediaTrack[];
  subtitleTracks: MediaTrack[];
  audio: number | null;
  subtitle: number | null;
  paused: boolean;
  encodedUntil: number;
}
export interface PlaybackControl {
  compatible?: boolean;
  /** Ver yo: convert at this height from now on, because the conversion cannot keep up. */
  maxHeight?: number;
  generation?: string;
  seek?: number;
  audio?: number | null;
  subtitle?: number | null;
  paused?: boolean;
}
export interface FirewallState {
  connected: boolean;
  enabled: boolean;
  verified: boolean;
  message: string;
  network?: { address: string; subnet: string; interfaceAlias: string };
  networks?: { address: string; subnet: string; interfaceAlias: string }[];
}
export interface ViewerLink {
  name: string;
  address: string;
  url: string;
}
export type CastPhase =
  'idle' | 'connecting' | 'loading' | 'waiting' | 'playing' | 'buffering' | 'paused' | 'error';
/**
 * Highest video variant to send. 1080p did not play on the old receiver that was tried; 1440p and
 * 2160p are for 4K televisions (Fire TV 4K, Chromecast with Google TV) and need the broadcast's
 * own maximum resolution and its source to reach them.
 */
export const CAST_QUALITIES = [480, 720, 1080, 1440, 2160];
/** Maximum resolutions a broadcast can be prepared at; never above its source. */
export const EMIT_HEIGHTS = [360, 480, 720, 1080, 1440, 2160];
/** How a height is called in the panel. */
export const heightLabel = (height: number) =>
  height === 2160 ? '2160p (4K)' : height === 1440 ? '1440p (2K)' : `${height}p`;
export interface CastDevice {
  name: string;
  address: string;
  model?: string;
  /** Absent means Chromecast. */
  kind?: 'firetv';
}
export interface CastState {
  phase: CastPhase;
  device: CastDevice | null;
  quality: number;
  message: string;
}
export interface AppStatus {
  /** One entry per television sent to. */
  casts: CastState[];
  stream: StreamState;
  local: StreamState;
  firewall: FirewallState;
  viewers: number;
  viewerUrl: string | null;
  viewerUrls: ViewerLink[];
  importing: boolean;
  importError: string | null;
  testMode: boolean;
}
export interface MediaInfo {
  available: boolean;
  ffmpeg: boolean;
  ffprobe: boolean;
  encoders: Encoder[];
  cpu: string;
  cores: number;
  error?: string;
}
export const PHASE_LABELS: Record<StreamPhase, string> = {
  idle: 'Sin emisión',
  probing: 'Analizando fuente',
  preparing: 'Preparando emisión',
  live: 'En directo',
  reconnecting: 'Reconectando',
  stopping: 'Deteniendo',
  error: 'Emisión detenida',
};
