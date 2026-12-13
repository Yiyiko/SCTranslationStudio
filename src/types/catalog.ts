export interface UnitDef {
  id: string;
  name: string;
  nameZh: string;
  shortName: string;
  color: string;
  accentColor: string;
  order: number;
  logoFile: string;
}

export interface CharacterDef {
  id: string;
  gameCode: string;
  unitId: string;
  nameJp: string;
  nameZh: string;
  aliases: readonly string[];
  color: string;
  order: number;
  portraitFile: string;
}

export type StoryTranslationStatus = 'human_full' | 'human_partial' | 'ai_only' | 'untranslated';

export type StorySubCategory =
  | 'p_card'
  | 's_card'
  | 'produce_arc'
  | 'event'
  | 'special'
  | 'daily_misc';

export interface CatalogStoryEntry {
  infoPath: string;
  storyId: string;
  cat: string;
  unitId: string;
  charId: string | null;
  charNameJp: string | null;
  charNameZh: string | null;
  subCategory: StorySubCategory;
  typeLabel: string;
  chapterKey: string;
  cardOrEventName: string;
  title: string;
  titleZh: string;
  part: string;
  releaseDate: string | null;
  timelineOrder: number;
  totalLines: number;
  suggestedPath: string;
  cardCode?: string | null;
  thumbPath?: string | null;
  cardArtPath?: string | null;
  fesArtPath?: string | null;
  status: StoryTranslationStatus;
  coveragePct: number;
  translatedLines: number;
  translator: string;
  ownerGithubId: number | null;
  ownerGithubLogin: string | null;
  ownershipSource: 'legacy' | 'human' | 'ai' | 'none';
  dataRelPath: string | null;
  aiRelPath: string | null;
  hasTemplate: boolean;
}

export interface CatalogChapterGroup {
  chapterKey: string;
  unitId: string;
  charId: string | null;
  charNameJp: string | null;
  charNameZh: string | null;
  subCategory: StorySubCategory;
  typeLabel: string;
  title: string;
  releaseDate: string | null;
  year: string;
  timelineOrder: number;
  cardCode?: string | null;
  thumbPath?: string | null;
  cardArtPath?: string | null;
  fesArtPath?: string | null;
  isPlaceholder?: boolean;
  storyIds: string[];
  totalStories: number;
  humanFullCount: number;
  humanPartialCount: number;
  aiOnlyCount: number;
  untranslatedCount: number;
  translators: string[];
}

export interface CatalogStatusIndex {
  version: string;
  generatedAt: string;
  stats: {
    totalStories: number;
    humanFull: number;
    humanPartial: number;
    aiOnly: number;
    untranslated: number;
    withTemplate: number;
    totalChapters: number;
  };
  units: UnitDef[];
  characters: CharacterDef[];
  chapters: CatalogChapterGroup[];
  stories: CatalogStoryEntry[];
}

export type AllowlistMode = 'strict' | 'review';

export interface AllowlistEntry {
  id: number | null;
  login: string;
  displayName?: string;
  note?: string;
  enabled: boolean;
  addedAt: string;
  addedBy?: string;
}

export interface AllowlistConfig {
  version: number;
  mode: AllowlistMode;
  updatedAt: string;
  admins: AllowlistEntry[];
  translators: AllowlistEntry[];
}

export interface RepoManifest {
  repo: string;
  version: string;
  generatedAt: string;
  commit: string;
  stats: CatalogStatusIndex['stats'];
  files: {
    catalogStatus: { path: string; sha256: string; bytes: number };
    ownership: { path: string; sha256: string; bytes: number };
    allowlist?: { path: string; sha256: string; bytes: number };
    assetsManifest?: { path: string; sha256: string; bytes: number };
  };
}

export interface GitHubUser {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
}

export interface AuthSession {
  token: string;
  user: GitHubUser;
  translatorDisplayName: string;
  authMode: 'device_oauth' | 'pat';
}

export type ThemeMode = 'system' | 'light' | 'dark';
export type PreviewModePreference = 'quick' | 'performance';

export interface StoryClaimRecord {
  infoPath: string;
  storyId: string;
  title: string;
  issueNumber: number;
  issueUrl: string;
  claimerGithubId: number;
  claimerLogin: string;
  claimerDisplayName: string;
  claimedAt: string;
  expiresAt: string;
  note: string;
}

export interface ClaimsIndex {
  version: 1;
  updatedAt: string;
  claims: Record<string, StoryClaimRecord>;
}

export interface WhisperVoiceTrack {
  filename: string;
  relPath: string;
  url: string;
  size: number;
  contentType: string;
  title: string;
  uploadedAt?: string;
}

export interface WhisperVoiceListResponse {
  ok: boolean;
  supportIdolId: string;
  count: number;
  totalBytes: number;
  tracks: WhisperVoiceTrack[];
}

export interface AppSettings {
  dataRepoOwner: string;
  dataRepoName: string;
  mirrorBaseUrls: string[];
  customMirrorUrl: string;
  cardArtBaseUrl: string;
  performanceAssetBaseUrl: string;
  defaultPreviewMode: PreviewModePreference;
  enableDesktopAssetCache: boolean;
  githubOAuthClientId: string;
  autoCheckUpdatesOnStart: boolean;
  themeMode: ThemeMode;
  useUnitAurora: boolean;
}
