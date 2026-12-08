// Ambient declarations for Sango's concatenated browser UI bundle (`src/ui/js/*.js`).
// Enables TypeScript (`tsc --noEmit`) to catch undeclared identifiers, typos, duplicate
// top-level declarations, unreachable code, and impossible comparisons across all ~41k LOC.

declare const Hls: any;

// Guarded optional/legacy cross-module hooks checked via `typeof fn === 'function'`
declare const openFriendCompare: ((...args: any[]) => any) | undefined;
declare const brainMeterHtml: ((...args: any[]) => any) | undefined;
declare const renderYtUpNext: ((...args: any[]) => any) | undefined;
declare const refreshMonoReadiness: ((...args: any[]) => any) | undefined;
declare const openCreateAccountEditor: ((...args: any[]) => any) | undefined;
declare const rememberDictRecent: ((...args: any[]) => any) | undefined;
declare const renderStats: ((...args: any[]) => any) | undefined;
declare const openArenaPeerInspect: ((...args: any[]) => any) | undefined;

interface Window {
  __arenaTimeHour?: number | null;
  __arena3dReady?: boolean;
  __setArenaDev?: (opts?: Record<string, any>) => void;
  __switchArenaWeek?: (delta: number) => any;
  __arenaVisBound?: boolean;
  __sangoTelemetryInit?: boolean;
  __sangoClipAc?: AudioContext;
  _lastVidSubShadow?: string;
  _ukabuTabGen?: number;
  lastWatchHub?: string;
  SangoWorldEngine?: Record<string, any>;
  ensureSubtitleFontLoaded?: (fontKey?: string) => void;
  _openSocialFold?: string;
  Hls?: any;
  YT?: any;
  onYouTubeIframeAPIReady?: () => void;
  webkitAudioContext?: typeof AudioContext;
  showOpenFilePicker?: (...args: any[]) => Promise<any>;
}

interface Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface Navigator {
  standalone?: boolean;
}
