import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  ExternalLink,
  Eye,
  FileUp,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Pause,
  PencilLine,
  Play,
  RefreshCw,
  Ruler,
  SkipForward,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import {
  checkLiveStoryCloudStatus,
  fetchAiReferenceCsv,
  fetchStoryCsvForPreview,
  fetchStoryVisualCues,
  getCardAssetUrl,
  getPortraitUrl,
  getRemotePortraitUrl,
  isTauriRuntime,
  openLocalCsvWithPath,
  saveCsvFileLocally,
  type StoryVisualCue,
} from '../lib/data-service';
import { formatRemainingClaimDays } from '../lib/claims-service';
import {
  analyzeLineGlossary,
  collectGlossaryWarningIndices,
  loadCustomGlossary,
  saveCustomGlossary,
  type CustomGlossaryRule,
} from '../lib/glossary-hints';
import { measureVisualWidth } from '../lib/lint-core';
import {
  applyDraftToDoc,
  applyLineEdit,
  buildDraftFromDoc,
  buildDraftKey,
  countModifiedLines,
  createEditableStory,
  deleteEditorDraft,
  evaluateEditorSubmitPermission,
  extractAiReferenceMap,
  getModifiedLineIndexSet,
  hasModifiedExistingNonEmptyLine,
  isDocDirty,
  loadEditorDraft,
  resolveAiReferenceForLine,
  revertLineEdit,
  saveEditorDraft,
  serializeEditableStory,
  updateDocTranslator,
  type AiReferenceMap,
  type EditableStoryDoc,
  type StoryEditorDraft,
} from '../lib/story-editor';
import {
  DIALOGUE_HARD_OVERFLOW_LEN,
  DIALOGUE_MAX_LINES,
  parseStoryCsvForPreview,
  resolveSpeakerCharacter,
  type PreviewLineItem,
} from '../lib/story-preview';
import type {
  AppSettings,
  AuthSession,
  CatalogStoryEntry,
  CharacterDef,
  StoryClaimRecord,
} from '../types/catalog';
import { LineEditor } from './preview/LineEditor';
import { TranscriptSidebar, type LineFilter } from './preview/TranscriptSidebar';
import { evaluateVideoExportPermission } from '../lib/offline-video-exporter';
import { ScenarioPlayerFrame } from './ScenarioPlayerFrame';
import { VideoExportModal } from './VideoExportModal';

export interface StoryPreviewLaunchPayload {
  title: string;
  stories?: CatalogStoryEntry[];
  initialStoryId?: string | null;
  initialCsv?: {
    name: string;
    content: string;
    sourceLabel?: string;
    story?: CatalogStoryEntry | null;
  } | null;
  chapterArtUrl?: string | null;
  startInEditMode?: boolean;
}

export interface EditedStorySubmitPayload {
  name: string;
  content: string;
  story: CatalogStoryEntry | null;
  title: string;
}

interface StoryPreviewModalProps {
  open: boolean;
  payload: StoryPreviewLaunchPayload | null;
  characters: readonly CharacterDef[];
  settings: AppSettings;
  session?: AuthSession | null;
  isAdmin?: boolean;
  canShowVideoExport?: boolean;
  catalogByInfo?: Map<string, CatalogStoryEntry>;
  claimsMap?: Map<string, StoryClaimRecord>;
  onSubmitEditedCsv?: (payload: EditedStorySubmitPayload) => void;
  onOpenBatchVideoExport?: (chapterKey: string) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type DisplayMode = 'zh' | 'bilingual' | 'jp';

function formatDraftTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function StoryPreviewModal({
  open,
  payload,
  characters,
  settings,
  session = null,
  isAdmin = false,
  canShowVideoExport = false,
  catalogByInfo,
  claimsMap,
  onSubmitEditedCsv,
  onOpenBatchVideoExport,
  onClose,
  onToast,
}: StoryPreviewModalProps) {
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const tauriDesktop = useMemo(() => isTauriRuntime(), []);

  const stories = useMemo(() => {
    const list = payload?.stories ?? [];
    return [...list].sort(
      (a, b) => a.part.localeCompare(b.part) || a.storyId.localeCompare(b.storyId),
    );
  }, [payload]);

  const [activeStoryId, setActiveStoryId] = useState<string | null>(null);
  const [csvLabel, setCsvLabel] = useState('preview.csv');
  const [sourceLabel, setSourceLabel] = useState('');
  const [sourceKind, setSourceKind] = useState<'local' | 'human' | 'ai' | 'template'>('local');
  const [localFilePath, setLocalFilePath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Editable document model + debounced CSV text for full lint
  const [editorDoc, setEditorDoc] = useState<EditableStoryDoc | null>(null);
  const [debouncedCsvText, setDebouncedCsvText] = useState('');
  const [editMode, setEditMode] = useState(false);

  // Quick vs Full Pixi+Spine Performance mode + bidirectional iframe bridge signals
  const [stageMode, setStageMode] = useState<'quick' | 'performance'>('quick');
  const [seekRequest, setSeekRequest] = useState<{ seq: number; lineIndex: number } | null>(null);
  const [patchRequest, setPatchRequest] = useState<{
    seq: number;
    lineIndex: number;
    text: string;
  } | null>(null);
  const seekSeqRef = useRef(0);
  const patchSeqRef = useRef(0);
  const patchTimerRef = useRef<number | null>(null);

  // Draft autosave / restore
  const [pendingDraft, setPendingDraft] = useState<StoryEditorDraft | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);

  // AI reference lines for translator comparison
  const [aiRefMap, setAiRefMap] = useState<AiReferenceMap | null>(null);

  // Live cloud conflict guard before submitting
  const [checkingSubmit, setCheckingSubmit] = useState(false);
  const [liveCloudConflict, setLiveCloudConflict] = useState<{ translator: string | null } | null>(
    null,
  );

  // Visual cues & stage state
  const [visualCues, setVisualCues] = useState<{
    byId: Map<string, StoryVisualCue>;
    bySeq: StoryVisualCue[];
  } | null>(null);
  const [bgFailed, setBgFailed] = useState(false);
  const [videoExportOpen, setVideoExportOpen] = useState(false);
  const [useSceneBg, setUseSceneBg] = useState(true);
  const [showRuler, setShowRuler] = useState(true);
  const [displayMode, setDisplayMode] = useState<DisplayMode>('zh');
  const [lineFilter, setLineFilter] = useState<LineFilter>('all');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [autoSpeedMs, setAutoSpeedMs] = useState(2500);
  const [dragHover, setDragHover] = useState(false);

  const activeStory = useMemo(() => {
    if (activeStoryId) {
      const hit = stories.find((s) => s.storyId === activeStoryId);
      if (hit) return hit;
    }
    return payload?.initialCsv?.story ?? stories[0] ?? null;
  }, [activeStoryId, stories, payload]);

  // Resolve catalog entry even for local CSV files via infoPath so ownership protection always applies
  const resolvedCatalogStory = useMemo(() => {
    if (activeStory) return activeStory;
    if (editorDoc?.infoPath && catalogByInfo?.has(editorDoc.infoPath)) {
      return catalogByInfo.get(editorDoc.infoPath) ?? null;
    }
    return null;
  }, [activeStory, editorDoc?.infoPath, catalogByInfo]);

  const dirty = useMemo(() => (editorDoc ? isDocDirty(editorDoc) : false), [editorDoc]);
  const modifiedCount = useMemo(
    () => (editorDoc ? countModifiedLines(editorDoc) : 0),
    [editorDoc],
  );
  const modifiedIndices = useMemo(
    () => (editorDoc ? getModifiedLineIndexSet(editorDoc) : new Set<number>()),
    [editorDoc],
  );

  const draftKey = useMemo(
    () => buildDraftKey(editorDoc?.infoPath ?? resolvedCatalogStory?.infoPath ?? null, csvLabel),
    [editorDoc?.infoPath, resolvedCatalogStory?.infoPath, csvLabel],
  );

  const fallbackTranslator = session?.translatorDisplayName || session?.user.login || '';

  const initLoadedDocument = useCallback(
    (
      rawCsv: string,
      label: string,
      kind: 'local' | 'human' | 'ai' | 'template',
      srcLabel: string,
      filePath: string | null = null,
    ) => {
      const doc = createEditableStory(rawCsv, { fallbackTranslator });
      setEditorDoc(doc);
      setDebouncedCsvText(rawCsv);
      setCsvLabel(label);
      setSourceKind(kind);
      setSourceLabel(srcLabel);
      setLocalFilePath(filePath);
      setPendingDraft(null);
      setDraftSavedAt(null);
      setLiveCloudConflict(null);
    },
    [fallbackTranslator],
  );

  const loadRemoteStory = useCallback(
    async (story: CatalogStoryEntry, preserveIndex = false) => {
      setLoading(true);
      setLoadError('');
      setAutoPlaying(false);
      setBgFailed(false);
      try {
        const res = await fetchStoryCsvForPreview(story, settings);
        initLoadedDocument(
          res.csvText,
          story.dataRelPath ?? story.suggestedPath,
          res.source,
          res.sourceLabel,
          null,
        );
        if (!preserveIndex) setCurrentIndex(0);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [settings, initLoadedDocument],
  );

  // Initialize when modal opens or payload changes
  useEffect(() => {
    if (!open || !payload) return;
    setAutoPlaying(false);
    setLineFilter('all');
    setLoadError('');
    setBgFailed(false);
    setEditMode(Boolean(payload.startInEditMode));
    setLiveCloudConflict(null);
    setSeekRequest(null);
    setPatchRequest(null);
    const preferPerformance =
      settings.defaultPreviewMode === 'performance' &&
      (typeof window === 'undefined' || window.innerWidth >= 900);
    setStageMode(preferPerformance ? 'performance' : 'quick');

    if (payload.initialCsv) {
      setActiveStoryId(payload.initialCsv.story?.storyId ?? payload.initialStoryId ?? null);
      initLoadedDocument(
        payload.initialCsv.content,
        payload.initialCsv.name,
        'local',
        payload.initialCsv.sourceLabel ?? '本地待上传 / 预览文件',
        null,
      );
      setCurrentIndex(0);
      setLoading(false);
      return;
    }

    const startId = payload.initialStoryId ?? stories[0]?.storyId ?? null;
    setActiveStoryId(startId);
    const target = stories.find((s) => s.storyId === startId) ?? stories[0] ?? null;
    if (target) {
      void loadRemoteStory(target, false);
    } else {
      setEditorDoc(null);
      setDebouncedCsvText('');
      setLoadError('当前卡片暂无可加载的剧情文件，你可以直接拖入本地 .csv 文件进行预览或编辑。');
    }
  }, [open, payload, stories, loadRemoteStory, initLoadedDocument]);

  // Cleanup pending debounced live-patch timer on unmount
  useEffect(() => {
    return () => {
      if (patchTimerRef.current !== null) {
        window.clearTimeout(patchTimerRef.current);
      }
    };
  }, []);

  const requestStageSeek = useCallback((lineIndex: number) => {
    seekSeqRef.current += 1;
    setSeekRequest({ seq: seekSeqRef.current, lineIndex });
  }, []);

  const schedulePerformanceTextPatch = useCallback(
    (lineIndex: number, text: string) => {
      if (stageMode !== 'performance') return;
      if (patchTimerRef.current !== null) {
        window.clearTimeout(patchTimerRef.current);
      }
      patchTimerRef.current = window.setTimeout(() => {
        patchSeqRef.current += 1;
        setPatchRequest({ seq: patchSeqRef.current, lineIndex, text });
      }, 350);
    },
    [stageMode],
  );

  // Debounce full CSV serialization for lint/sidebar updates (~250ms)
  useEffect(() => {
    if (!editorDoc) return;
    const timer = window.setTimeout(() => {
      setDebouncedCsvText(serializeEditableStory(editorDoc, { preserveExtraColumns: false }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [editorDoc]);

  // Check IndexedDB for saved draft whenever a new document loads
  useEffect(() => {
    if (!open || !editorDoc) return;
    let alive = true;
    const key = buildDraftKey(editorDoc.infoPath ?? resolvedCatalogStory?.infoPath ?? null, csvLabel);
    void loadEditorDraft(key).then((found) => {
      if (!alive || !found) return;
      if (Object.keys(found.edits).length > 0 || found.translator !== editorDoc.baseTranslator) {
        setPendingDraft(found);
      }
    });
    return () => {
      alive = false;
    };
    // Only check when baseDigest or draftKey changes (i.e. newly loaded doc)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editorDoc?.baseDigest, draftKey]);

  // Autosave draft ~1s after user edits; clear stale draft if user reverted all edits
  useEffect(() => {
    if (!open || !editorDoc) return;
    if (!dirty) {
      if (draftSavedAt) {
        void deleteEditorDraft(draftKey);
        setDraftSavedAt(null);
      }
      return;
    }
    const timer = window.setTimeout(() => {
      const draft = buildDraftFromDoc(editorDoc, draftKey, csvLabel);
      if (!draft) return;
      void saveEditorDraft(draft).then(() => {
        setDraftSavedAt(draft.savedAt);
      });
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [open, editorDoc, dirty, draftSavedAt, draftKey, csvLabel]);

  // Fetch optional AI reference CSV in background for translator comparison
  useEffect(() => {
    if (!open || !resolvedCatalogStory?.aiRelPath) {
      setAiRefMap(null);
      return;
    }
    let alive = true;
    void fetchAiReferenceCsv(resolvedCatalogStory, settings).then((aiCsv) => {
      if (!alive) return;
      setAiRefMap(aiCsv ? extractAiReferenceMap(aiCsv) : null);
    });
    return () => {
      alive = false;
    };
  }, [open, resolvedCatalogStory, settings]);

  const parsed = useMemo(() => {
    if (!debouncedCsvText) return null;
    return parseStoryCsvForPreview(debouncedCsvText, csvLabel);
  }, [debouncedCsvText, csvLabel]);

  // Clamp currentIndex whenever parsed lines change
  useEffect(() => {
    if (!parsed) return;
    setCurrentIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, parsed.lines.length - 1))));
  }, [parsed]);

  // Fetch optional scene backgrounds & voice cues in background
  const resolvedInfoPath = editorDoc?.infoPath ?? parsed?.infoPath ?? resolvedCatalogStory?.infoPath ?? null;
  useEffect(() => {
    if (!open || !resolvedInfoPath) {
      setVisualCues(null);
      return;
    }
    let alive = true;
    setVisualCues(null);
    setBgFailed(false);
    void fetchStoryVisualCues(resolvedInfoPath, settings).then((res) => {
      if (alive) setVisualCues(res);
    });
    return () => {
      alive = false;
    };
  }, [open, resolvedInfoPath, settings]);

  const videoExportPermission = useMemo(
    () =>
      evaluateVideoExportPermission({
        story: resolvedCatalogStory,
        session,
        isAdmin,
        ownerFeatureEnabled: canShowVideoExport,
        sourceKind,
      }),
    [resolvedCatalogStory, session, isAdmin, canShowVideoExport, sourceKind],
  );

  // Instant 0ms live current line: overlays editorDoc's immediate `trans` onto parsed line
  const currentLine: PreviewLineItem | null = useMemo(() => {
    const base = parsed?.lines[currentIndex] ?? null;
    if (!base) return null;
    const live = editorDoc?.lines[currentIndex];
    if (!live || live.trans === base.transZh) return base;

    const zhLines = live.trans ? live.trans.split('\n') : [];
    const lineWidths = zhLines.map((l) => measureVisualWidth(l));
    const maxLineWidth = lineWidths.length > 0 ? Math.max(...lineWidths) : 0;
    const isUntranslated = Boolean(base.textJp.trim()) && !live.trans.trim();
    const isOverRecommended = maxLineWidth > base.maxRecommendedWidth;
    const isHardOverflow = maxLineWidth > base.hardOverflowWidth;
    const isTooManyLines = !base.isSelect && zhLines.length > DIALOGUE_MAX_LINES;

    return {
      ...base,
      transZh: live.trans,
      zhLines,
      lineWidths,
      maxLineWidth,
      isUntranslated,
      isOverRecommended,
      isHardOverflow,
      isTooManyLines,
    };
  }, [parsed, editorDoc, currentIndex]);

  // Resolve visual cue (bg + voice) for current line
  const currentCue: StoryVisualCue | null = useMemo(() => {
    if (!visualCues || !currentLine) return null;
    if (currentLine.id && visualCues.byId.has(currentLine.id)) {
      return visualCues.byId.get(currentLine.id)!;
    }
    return visualCues.bySeq[currentLine.index] ?? null;
  }, [visualCues, currentLine]);

  // Reset bgFailed when bgUrl changes
  useEffect(() => {
    setBgFailed(false);
  }, [currentCue?.bgUrl]);

  // Auto-play timer (paused automatically in edit mode)
  useEffect(() => {
    if (!open || !autoPlaying || editMode || !parsed || parsed.lines.length === 0) return;
    const timer = window.setInterval(() => {
      setCurrentIndex((prev) => {
        if (prev >= parsed.lines.length - 1) {
          setAutoPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, autoSpeedMs);
    return () => window.clearInterval(timer);
  }, [open, autoPlaying, editMode, autoSpeedMs, parsed]);

  const confirmLeaveIfDirty = useCallback(
    (actionLabel: string): boolean => {
      if (!dirty) return true;
      return window.confirm(
        `当前有 ${modifiedCount} 句未导出的修改（本地草稿已自动保存）。确认${actionLabel}吗？`,
      );
    },
    [dirty, modifiedCount],
  );

  const handleRequestClose = useCallback(() => {
    if (!confirmLeaveIfDirty('关闭预览窗口')) return;
    onClose();
  }, [confirmLeaveIfDirty, onClose]);

  // Keyboard navigation outside inputs
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        // When performance player is in native fullscreen, let Esc exit fullscreen instead of closing preview
        if (document.fullscreenElement) return;
        e.preventDefault();
        handleRequestClose();
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setAutoPlaying(false);
        setCurrentIndex((prev) => {
          const next = parsed ? Math.min(parsed.lines.length - 1, prev + 1) : prev;
          if (stageMode === 'performance' && next !== prev) requestStageSeek(next);
          return next;
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setAutoPlaying(false);
        setCurrentIndex((prev) => {
          const next = Math.max(0, prev - 1);
          if (stageMode === 'performance' && next !== prev) requestStageSeek(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, parsed, handleRequestClose, stageMode, requestStageSeek]);

  // Keep active row scrolled into view in the sidebar
  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentIndex]);

  const [customGlossary, setCustomGlossary] = useState<CustomGlossaryRule[]>(() =>
    loadCustomGlossary(),
  );

  const handleAddCustomGlossary = useCallback((wrong: string, suggested: string) => {
    setCustomGlossary((prev) => {
      const filtered = prev.filter((r) => r.wrong !== wrong);
      const next: CustomGlossaryRule[] = [
        { id: `custom-${Date.now()}`, wrong, suggested, reason: '自定义词条' },
        ...filtered,
      ];
      saveCustomGlossary(next);
      return next;
    });
  }, []);

  const handleRemoveCustomGlossary = useCallback((id: string) => {
    setCustomGlossary((prev) => {
      const next = prev.filter((r) => r.id !== id);
      saveCustomGlossary(next);
      return next;
    });
  }, []);

  const glossaryWarningIndices = useMemo(
    () => (parsed ? collectGlossaryWarningIndices(parsed.lines, customGlossary) : new Set<number>()),
    [parsed, customGlossary],
  );

  const filteredLines = useMemo(() => {
    if (!parsed) return [];
    if (lineFilter === 'all') return parsed.lines;
    if (lineFilter === 'missing') return parsed.lines.filter((l) => l.isUntranslated);
    if (lineFilter === 'modified') return parsed.lines.filter((l) => modifiedIndices.has(l.index));
    if (lineFilter === 'glossary') {
      return parsed.lines.filter((l) => glossaryWarningIndices.has(l.index));
    }
    if (lineFilter === 'width') {
      return parsed.lines.filter((l) => l.isOverRecommended || l.isTooManyLines);
    }
    return parsed.lines.filter(
      (l) =>
        l.issues.length > 0 ||
        l.isUntranslated ||
        l.isTooManyLines ||
        glossaryWarningIndices.has(l.index),
    );
  }, [parsed, lineFilter, modifiedIndices, glossaryWarningIndices]);

  // Strict no-overwrite-others submit permission
  const submitPermission = useMemo(
    () =>
      evaluateEditorSubmitPermission({
        story: resolvedCatalogStory,
        currentUserId: session?.user.id ?? null,
        isAdmin,
        modifiedExistingNonEmptyLine: editorDoc ? hasModifiedExistingNonEmptyLine(editorDoc) : false,
        liveCloudConflict,
      }),
    [resolvedCatalogStory, session?.user.id, isAdmin, editorDoc, liveCloudConflict],
  );

  const contactAdminUrl = useMemo(() => {
    const title = encodeURIComponent(
      `[权限申请] 申请修改已有译文：${resolvedInfoPath ?? csvLabel}`,
    );
    const body = encodeURIComponent(
      [
        `申请修改剧情：\`${resolvedInfoPath ?? csvLabel}\``,
        `申请人 GitHub：${session?.user.login ? `@${session.user.login}` : '（请填写）'}`,
        '修改原因（如错别字修订、校对润色等）：',
      ].join('\n'),
    );
    return `https://github.com/${settings.dataRepoOwner}/${settings.dataRepoName}/issues/new?title=${title}&body=${body}`;
  }, [settings.dataRepoOwner, settings.dataRepoName, resolvedInfoPath, csvLabel, session?.user.login]);

  if (!open || !payload) return null;

  const fallbackCardArt =
    payload.chapterArtUrl ??
    getCardAssetUrl(resolvedCatalogStory?.cardArtPath ?? resolvedCatalogStory?.thumbPath, settings);
  const stageBgUrl =
    useSceneBg && currentCue?.bgUrl && !bgFailed ? currentCue.bgUrl : fallbackCardArt;
  const usingRealSceneBg = Boolean(useSceneBg && currentCue?.bgUrl && !bgFailed);

  const speakerChar = currentLine ? resolveSpeakerCharacter(currentLine.speaker, characters) : null;
  const accentColor = speakerChar?.color ?? '#38bdf8';

  const currentAiRef = resolveAiReferenceForLine(aiRefMap, currentLine);
  const activeClaimForStory = resolvedInfoPath ? claimsMap?.get(resolvedInfoPath) ?? null : null;
  const claimedByOther = Boolean(
    activeClaimForStory && activeClaimForStory.claimerGithubId !== session?.user.id,
  );
  const currentGlossary = currentLine
    ? analyzeLineGlossary(currentLine, customGlossary)
    : { warnings: [], termRefs: [], speakerHint: null };

  const suggestedExportFilename = (() => {
    const raw =
      resolvedCatalogStory?.suggestedPath.split('/').pop() ??
      csvLabel.split(/[\\/]/).pop() ??
      'story.csv';
    return raw.toLowerCase().endsWith('.csv') ? raw : `${raw}.csv`;
  })();

  const handleLoadLocalFile = async (file: File) => {
    if (!confirmLeaveIfDirty('加载新的本地 CSV')) return;
    try {
      const text = await file.text();
      initLoadedDocument(text, file.name, 'local', `本地实时加载：${file.name}`, null);
      setLoadError('');
      setAutoPlaying(false);
      onToast(`已热加载本地 CSV：${file.name}（保留当前预览位置）`);
    } catch (e) {
      onToast(`读取本地文件失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleOpenLocalFileClick = async () => {
    if (tauriDesktop) {
      try {
        const picked = await openLocalCsvWithPath();
        if (!picked) return;
        if (!confirmLeaveIfDirty('加载新的本地 CSV')) return;
        initLoadedDocument(
          picked.content,
          picked.name,
          'local',
          `本地文件：${picked.name}`,
          picked.filePath,
        );
        setLoadError('');
        setAutoPlaying(false);
        onToast(`已打开本地 CSV：${picked.name}（支持 Ctrl+S 直接覆盖保存）`);
        return;
      } catch {
        // Fallback to hidden file input if native open fails
      }
    }
    localFileInputRef.current?.click();
  };

  const handleSaveExport = async (forceSaveAs: boolean) => {
    if (!editorDoc) return;
    const csvOut = serializeEditableStory(editorDoc, { preserveExtraColumns: true });
    const res = await saveCsvFileLocally(csvOut, suggestedExportFilename, {
      existingPath: localFilePath,
      forceSaveAs,
    });
    if (!res) return; // User cancelled Save As dialog
    if (res.savedPath) {
      setLocalFilePath(res.savedPath);
    }
    onToast(
      res.method === 'tauri_overwrite'
        ? `已保存到原文件：${res.savedPath}`
        : res.method === 'tauri_save_as'
          ? `已另存为：${res.savedPath}`
          : `已下载标准 CSV：${suggestedExportFilename}`,
    );
  };

  const handleSubmitEdited = async () => {
    if (!editorDoc) return;
    if (!submitPermission.allowed) {
      onToast(submitPermission.message);
      return;
    }

    // Live cloud freshness check for non-admins claiming untranslated / AI stories
    if (
      !isAdmin &&
      resolvedCatalogStory &&
      (resolvedCatalogStory.status === 'untranslated' || resolvedCatalogStory.status === 'ai_only')
    ) {
      setCheckingSubmit(true);
      try {
        const live = await checkLiveStoryCloudStatus(resolvedCatalogStory, settings);
        if (live.existsOnMain) {
          setLiveCloudConflict({ translator: live.translator });
          onToast(
            '云端已出现他人译文，不可覆盖他人翻译；如需修改请联系管理员开放权限（建议先下载本地 CSV 备份）',
          );
          return;
        }
      } finally {
        setCheckingSubmit(false);
      }
    }

    const normalizedOut = serializeEditableStory(editorDoc, {
      infoPath: resolvedCatalogStory?.infoPath ?? editorDoc.infoPath ?? undefined,
      preserveExtraColumns: false,
    });

    if (onSubmitEditedCsv) {
      onSubmitEditedCsv({
        name: suggestedExportFilename,
        content: normalizedOut,
        story: resolvedCatalogStory,
        title: resolvedCatalogStory
          ? `${resolvedCatalogStory.cardOrEventName} #${resolvedCatalogStory.part}`
          : payload.title,
      });
    } else {
      await handleSaveExport(true);
    }
  };

  const handleJumpNextIssue = () => {
    if (!parsed || parsed.lines.length === 0) return;
    const isProblem = (l: PreviewLineItem) =>
      l.issues.length > 0 ||
      l.isUntranslated ||
      l.isTooManyLines ||
      glossaryWarningIndices.has(l.index);
    const nextAfter = parsed.lines.find((l) => l.index > currentIndex && isProblem(l));
    const wrapped = nextAfter ?? parsed.lines.find(isProblem);
    if (wrapped) {
      setAutoPlaying(false);
      setCurrentIndex(wrapped.index);
      if (stageMode === 'performance') requestStageSeek(wrapped.index);
    } else {
      onToast('当前话全部台词 0 漏译、0 排版与术语警告！');
    }
  };

  const handleJumpNextUntranslated = () => {
    if (!editorDoc || editorDoc.lines.length === 0) return;
    const isMissing = (l: { textJp: string; trans: string }) =>
      Boolean(l.textJp.trim()) && !l.trans.trim();
    const nextAfter = editorDoc.lines.find((l) => l.index > currentIndex && isMissing(l));
    const wrapped = nextAfter ?? editorDoc.lines.find(isMissing);
    if (wrapped) {
      setAutoPlaying(false);
      setCurrentIndex(wrapped.index);
      if (stageMode === 'performance') requestStageSeek(wrapped.index);
    } else {
      onToast('本话已全部翻译完成！');
    }
  };

  const handlePlayVoice = () => {
    if (!currentCue?.voiceUrl) return;
    if (audioRef.current) {
      audioRef.current.pause();
    }
    const audio = new Audio(currentCue.voiceUrl);
    audioRef.current = audio;
    void audio.play().catch(() => {
      onToast('该句语音暂不可用或被浏览器拦截');
    });
  };

  const handleRestoreDraft = () => {
    if (!editorDoc || !pendingDraft) return;
    const restored = applyDraftToDoc(editorDoc, pendingDraft);
    setEditorDoc(restored);
    setDebouncedCsvText(serializeEditableStory(restored, { preserveExtraColumns: false }));
    setDraftSavedAt(pendingDraft.savedAt);
    setPendingDraft(null);
    setEditMode(true);
    onToast(`已恢复本地草稿（${Object.keys(pendingDraft.edits).length} 句修改）`);
  };

  const handleDiscardDraft = () => {
    if (!pendingDraft) return;
    void deleteEditorDraft(pendingDraft.draftKey);
    setPendingDraft(null);
    setDraftSavedAt(null);
    onToast('已丢弃该话本地草稿');
  };

  // Compute rendered text lines on the 16:9 stage
  const renderPrimaryLines = () => {
    if (!currentLine) return [];
    if (displayMode === 'jp') return currentLine.jpLines;
    if (currentLine.isUntranslated) return currentLine.jpLines;
    return currentLine.zhLines;
  };
  const primaryLines = renderPrimaryLines();

  const widthBadgeClass = !currentLine
    ? ''
    : currentLine.isHardOverflow
      ? 'bg-rose-500/90 text-white'
      : currentLine.isOverRecommended
        ? 'bg-amber-500/90 text-white'
        : 'bg-emerald-500/85 text-white';

  const totalLinesCount = editorDoc?.lines.length ?? parsed?.lines.length ?? 0;
  const liveTranslatedCount = editorDoc
    ? editorDoc.lines.filter((l) => l.trans.trim() !== '').length
    : parsed?.stats.translatedLines ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-md sm:p-5"
      onDragOver={(e) => {
        e.preventDefault();
        setDragHover(true);
      }}
      onDragLeave={() => setDragHover(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragHover(false);
        const f = Array.from(e.dataTransfer.files).find((x) =>
          x.name.toLowerCase().endsWith('.csv'),
        );
        if (f) void handleLoadLocalFile(f);
      }}
    >
      <div
        className={`ag-glass-strong flex h-[93vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl transition ${
          dragHover ? 'ring-4 ring-sky-400/70' : ''
        }`}
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 px-5 py-3 dark:border-white/10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {editMode ? (
                <PencilLine className="h-4 w-4 shrink-0 text-sky-500" />
              ) : (
                <Eye className="h-4 w-4 shrink-0 text-sky-500" />
              )}
              <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base dark:text-white">
                {editMode ? '实时预览与逐句汉化' : '本地快速剧情预览'} · {payload.title}
              </h2>
              {sourceLabel && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    sourceKind === 'human'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : sourceKind === 'local'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : sourceKind === 'ai'
                          ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {sourceLabel}
                </span>
              )}
              {modifiedCount > 0 && (
                <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                  已修改 {modifiedCount} 句
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {editorDoc?.translator ? `当前署名：${editorDoc.translator} · ` : ''}
              {resolvedInfoPath ?? csvLabel} ·{' '}
              {editMode
                ? '仅开放译文列编辑，实时刷新画面并自动保存本地草稿'
                : '点击画面或按 Space / ← / → 翻页，亦可拖入本地 .csv 或开启右侧「逐句编辑」'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Mode vs Full Pixi+Spine Performance Mode Toggle */}
            {editorDoc && editorDoc.lines.length > 0 && (
              <div className="ag-glass-pill inline-flex items-center rounded-xl p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setStageMode('quick')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition ${
                    stageMode === 'quick'
                      ? 'ag-accent-btn text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                  title="快速模式：即时渲染 20/24 字宽标尺与排版校对"
                >
                  <Eye className="h-3.5 w-3.5" />
                  快速
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAutoPlaying(false);
                    setStageMode('performance');
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition ${
                    stageMode === 'performance'
                      ? 'ag-accent-btn text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                  title="完整演出模式：PixiJS + Spine 动态立绘、BGM、SE 与语音完整播放"
                >
                  <Clapperboard className="h-3.5 w-3.5" />
                  完整演出
                </button>
              </div>
            )}

            {canShowVideoExport && editorDoc && editorDoc.lines.length > 0 && resolvedInfoPath && (
              <button
                type="button"
                onClick={() => {
                  setAutoPlaying(false);
                  setVideoExportOpen(true);
                }}
                className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-400/45 px-3 py-1.5 text-xs font-semibold text-fuchsia-700 transition hover:bg-fuchsia-500/15 dark:text-fuchsia-300"
                title={
                  videoExportPermission.allowChineseTrans
                    ? '站长私有：无 OBS 后台离线直出 1080p MP4 视频（中文/日文）与 Aegisub .ass 字幕'
                    : `站长私有：无 OBS 后台离线直出日文原版 MP4 / 空白轴 ASS（${videoExportPermission.reason}）`
                }
              >
                <Video className="h-3.5 w-3.5" />
                {videoExportPermission.allowChineseTrans ? '直出 MP4 / ASS' : '直出日文 MP4'}
              </button>
            )}

            {canShowVideoExport && onOpenBatchVideoExport && resolvedCatalogStory?.chapterKey && (
              <button
                type="button"
                onClick={() => {
                  setAutoPlaying(false);
                  onOpenBatchVideoExport(resolvedCatalogStory.chapterKey);
                }}
                className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-400/35 px-2.5 py-1.5 text-xs font-semibold text-fuchsia-700 hover:bg-fuchsia-500/15 dark:text-fuchsia-300"
                title="站长私有：打开本卡小节与同期关联卡的批量视频 / ASS 离线导出队列"
              >
                <Layers className="h-3.5 w-3.5" />
                批量导视频
              </button>
            )}

            {editorDoc && editorDoc.lines.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setAutoPlaying(false);
                  setEditMode((v) => !v);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  editMode
                    ? 'ag-accent-btn text-white shadow'
                    : 'ag-glass-pill border border-sky-400/45 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300'
                }`}
                title="开启/关闭实时逐句编辑与汉化面板"
              >
                <PencilLine className="h-3.5 w-3.5" />
                {editMode
                  ? '退出编辑'
                  : sourceKind === 'template'
                    ? '开始逐句汉化'
                    : '实时编辑译文'}
              </button>
            )}

            <input
              ref={localFileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLoadLocalFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => void handleOpenLocalFileClick()}
              className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
              title="选择本地 .csv 立即加载并预览/编辑"
            >
              <FileUp className="h-3.5 w-3.5" />
              加载本地 CSV
            </button>
            {activeStory && (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  if (!confirmLeaveIfDirty('刷新云端译文')) return;
                  void loadRemoteStory(activeStory, true);
                }}
                className="ag-glass-pill inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-white/75 dark:text-slate-300 dark:hover:bg-white/15"
                title="重新拉取云端最新译文"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                刷新云端
              </button>
            )}
            <button
              type="button"
              onClick={handleRequestClose}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Anti-collision banner when another translator holds an active claim */}
        {claimedByOther && activeClaimForStory && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-400/35 bg-amber-500/12 px-5 py-2 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 font-medium">
              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                防撞车提醒：该话正由 <strong>{activeClaimForStory.claimerDisplayName}</strong> (@
                {activeClaimForStory.claimerLogin}) 认领翻译中（
                {formatRemainingClaimDays(activeClaimForStory.expiresAt)}，至{' '}
                {activeClaimForStory.expiresAt.slice(0, 10)}），建议先沟通避免重复劳动。
              </span>
            </div>
            <a
              href={activeClaimForStory.issueUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-400/50 hover:bg-white dark:bg-amber-950/60 dark:text-amber-200"
            >
              查看认领 #{activeClaimForStory.issueNumber}
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}

        {/* Episode Switcher Bar */}
        {stories.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200/50 bg-slate-50/50 px-5 py-2 dark:border-white/10 dark:bg-white/[0.02]">
            <span className="shrink-0 text-[11px] font-semibold text-slate-400">话数切换：</span>
            {stories.map((s) => {
              const isActive = activeStory?.storyId === s.storyId && sourceKind !== 'local';
              return (
                <button
                  key={s.storyId}
                  type="button"
                  onClick={() => {
                    if (isActive) return;
                    if (!confirmLeaveIfDirty('切换到其他话')) return;
                    setActiveStoryId(s.storyId);
                    void loadRemoteStory(s, false);
                  }}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    isActive
                      ? 'ag-accent-btn text-white'
                      : 'ag-glass-pill text-slate-600 hover:bg-white/80 dark:text-slate-300 dark:hover:bg-white/10'
                  }`}
                >
                  #{s.part} {s.title.slice(0, 14)}
                  {s.title.length > 14 ? '…' : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* Main Split Layout: Left Stage + Controls / Editor | Right Transcript Sidebar */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Left Stage & Editor Column */}
          <div className="flex flex-1 flex-col justify-between overflow-y-auto p-3.5 sm:p-4">
            {/* Saved Draft Recovery Banner */}
            {pendingDraft && (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/45 bg-amber-500/12 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    发现未完成的本地草稿（{formatDraftTime(pendingDraft.savedAt)}，已译{' '}
                    {pendingDraft.translatedLines}/{pendingDraft.totalLines}，含{' '}
                    {Object.keys(pendingDraft.edits).length} 句修改）
                    {editorDoc && pendingDraft.baseDigest !== editorDoc.baseDigest
                      ? ' · 注意：底稿已变化，恢复将按行号回填'
                      : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRestoreDraft}
                    className="ag-accent-btn rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    恢复草稿
                  </button>
                  <button
                    type="button"
                    onClick={handleDiscardDraft}
                    className="ag-glass-pill rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-white/80 dark:text-slate-300"
                  >
                    丢弃
                  </button>
                </div>
              </div>
            )}

            {loading ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl bg-slate-900 text-slate-300">
                <Loader2 className="h-8 w-8 animate-spin text-sky-400" />
                <p className="mt-2.5 text-xs">正在拉取最新剧情 CSV 与场景信息...</p>
              </div>
            ) : loadError ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="h-8 w-8" />
                <p className="mt-2 font-semibold">{loadError}</p>
              </div>
            ) : !parsed || parsed.lines.length === 0 ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 p-6 text-center text-xs text-slate-500 dark:border-white/15 dark:bg-white/5 dark:text-slate-400">
                <FileUp className="h-8 w-8 text-sky-500" />
                <p className="mt-2 font-semibold">未解析到对话行，请拖入有效的剧情 .csv 文件</p>
              </div>
            ) : (
              <div>
                {/* 16:9 Stage: Full Pixi+Spine Performance Player OR Quick Lint Simulator */}
                <div className={editMode ? 'mx-auto w-full max-w-[680px]' : 'w-full'}>
                  {stageMode === 'performance' && editorDoc ? (
                    <ScenarioPlayerFrame
                      infoPath={resolvedInfoPath}
                      story={resolvedCatalogStory}
                      title={payload.title}
                      lines={editorDoc.lines}
                      sessionKey={`${resolvedInfoPath ?? csvLabel}::${editorDoc.baseDigest}`}
                      settings={settings}
                      initialLineIndex={currentIndex}
                      seekRequest={seekRequest}
                      patchRequest={patchRequest}
                      onTrackLineChange={(idx) => {
                        setCurrentIndex(idx);
                      }}
                      onFallbackToQuick={(reason) => {
                        setStageMode('quick');
                        if (reason) onToast(reason);
                      }}
                      onOpenVideoExport={
                        canShowVideoExport
                          ? () => {
                              setAutoPlaying(false);
                              setVideoExportOpen(true);
                            }
                          : undefined
                      }
                    />
                  ) : (
                  <div
                    onClick={() => {
                      setAutoPlaying(false);
                      setCurrentIndex((prev) => Math.min(parsed.lines.length - 1, prev + 1));
                    }}
                    className="group relative aspect-video w-full cursor-pointer select-none overflow-hidden rounded-2xl bg-slate-900 shadow-2xl ring-1 ring-black/15 dark:ring-white/15"
                  >
                    {/* Stage Background */}
                    {stageBgUrl ? (
                      <img
                        src={stageBgUrl}
                        alt="stage-bg"
                        onError={() => setBgFailed(true)}
                        className={`h-full w-full object-cover transition duration-500 ${
                          usingRealSceneBg ? 'brightness-90' : 'scale-105 blur-sm brightness-60'
                        }`}
                      />
                    ) : (
                      <div
                        className="h-full w-full"
                        style={{
                          background: `radial-gradient(circle at 30% 25%, ${accentColor}44, #0f172a 75%)`,
                        }}
                      />
                    )}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/15 to-slate-950/45" />

                    {/* Top Stage HUD */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-lg bg-black/55 px-2.5 py-1 font-mono text-[11px] font-semibold text-white backdrop-blur-md">
                          {currentIndex + 1} / {parsed.lines.length}
                        </span>
                        {currentLine && (
                          <span
                            className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold backdrop-blur-md ${widthBadgeClass}`}
                          >
                            最宽 {currentLine.maxLineWidth} 字 / {currentLine.zhLines.length || 1} 行
                          </span>
                        )}
                        {currentLine?.isTooManyLines && (
                          <span className="rounded-lg bg-rose-600/90 px-2 py-1 text-[11px] font-semibold text-white">
                            超过 {DIALOGUE_MAX_LINES} 行
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 rounded-xl bg-black/55 p-1 text-[11px] text-white backdrop-blur-md">
                        {(['zh', 'bilingual', 'jp'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setDisplayMode(m)}
                            className={`rounded-lg px-2 py-0.5 font-semibold transition ${
                              displayMode === m
                                ? 'bg-white text-slate-900'
                                : 'text-white/80 hover:text-white'
                            }`}
                          >
                            {m === 'zh' ? '仅中文' : m === 'bilingual' ? '双语' : '仅日文'}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowRuler((v) => !v)}
                          className={`ml-1 inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold transition ${
                            showRuler ? 'bg-sky-500 text-white' : 'text-white/75 hover:text-white'
                          }`}
                          title="显示/隐藏 20 字建议线与 24 字溢出线"
                        >
                          <Ruler className="h-3 w-3" />
                          标尺
                        </button>
                        <button
                          type="button"
                          onClick={() => setUseSceneBg((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold transition ${
                            useSceneBg
                              ? 'bg-emerald-500 text-white'
                              : 'text-white/75 hover:text-white'
                          }`}
                          title="切换游戏实景背景 / 卡面背景"
                        >
                          <ImageIcon className="h-3 w-3" />
                          实景
                        </button>
                        {currentCue?.voiceUrl && (
                          <button
                            type="button"
                            onClick={handlePlayVoice}
                            className="inline-flex items-center gap-1 rounded-lg bg-violet-500/90 px-2 py-0.5 font-semibold text-white hover:bg-violet-500"
                            title="试听该句游戏语音"
                          >
                            <Volume2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Center Select Choice Bubble */}
                    {currentLine?.isSelect ? (
                      <div className="absolute inset-0 flex flex-col items-center justify-center px-6">
                        <div className="mb-2 rounded-full bg-black/55 px-3 py-0.5 text-[11px] font-semibold text-sky-300 backdrop-blur">
                          选项分支（建议单行 ≤ 12 字）
                        </div>
                        <div className="sczh-game-font relative w-full max-w-md rounded-2xl border-2 border-sky-300/80 bg-white/95 px-6 py-4 text-center text-base font-bold text-slate-900 shadow-2xl">
                          {primaryLines.map((l, idx) => (
                            <div key={idx} className="leading-snug">
                              {l || '（空白选项）'}
                            </div>
                          ))}
                          {displayMode === 'bilingual' &&
                            currentLine.textJp &&
                            !currentLine.isUntranslated && (
                              <div className="mt-1.5 border-t border-slate-200 pt-1 text-xs font-normal text-slate-500">
                                {currentLine.textJp}
                              </div>
                            )}
                        </div>
                      </div>
                    ) : (
                      /* Bottom Authentic ShinyColors Dialogue Box */
                      <div className="absolute inset-x-4 bottom-4 sm:inset-x-8 sm:bottom-5">
                        {/* Speaker Nameplate Row */}
                        <div className="mb-1.5 flex items-end justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {speakerChar && (
                              <img
                                src={getPortraitUrl(speakerChar.portraitFile, settings)}
                                onError={(e) => {
                                  const img = e.currentTarget;
                                  if (!img.dataset.fallback) {
                                    img.dataset.fallback = '1';
                                    img.src = getRemotePortraitUrl(
                                      speakerChar.portraitFile,
                                      settings,
                                    );
                                  }
                                }}
                                alt={speakerChar.nameJp}
                                className="h-10 w-10 rounded-full border-2 border-white/90 bg-slate-800 object-cover shadow-lg"
                              />
                            )}
                            {currentLine?.speaker && (
                              <div
                                className="sczh-game-font inline-flex items-center gap-2 rounded-t-xl rounded-br-xl bg-slate-900/85 px-3.5 py-1 text-xs font-bold tracking-wide text-white shadow-lg backdrop-blur-md sm:text-sm"
                                style={{ borderLeft: `4px solid ${accentColor}` }}
                              >
                                <span>{currentLine.speaker}</span>
                                {speakerChar && speakerChar.nameJp !== currentLine.speaker && (
                                  <span className="text-[10px] font-normal text-white/65">
                                    {speakerChar.nameJp}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {currentLine?.isUntranslated && (
                            <span className="rounded-lg bg-amber-500/95 px-2.5 py-1 text-[11px] font-bold text-white shadow">
                              ⚠️ 该句未翻译（当前显示日文原文）
                            </span>
                          )}
                        </div>

                        {/* Dialogue Text Frame */}
                        <div className="relative overflow-hidden rounded-2xl border border-white/80 bg-white/92 px-5 py-3.5 text-slate-900 shadow-2xl backdrop-blur-md sm:px-6 sm:py-4">
                          {showRuler && !currentLine?.isSelect && (
                            <div className="pointer-events-none absolute inset-y-0 left-5 right-5 sm:left-6 sm:right-6">
                              <div
                                style={{ left: '20em' }}
                                className="absolute inset-y-0 border-r border-dashed border-emerald-500/70 text-[15px] sm:text-[17px]"
                              >
                                <span className="absolute right-1 top-0.5 rounded bg-emerald-500/15 px-1 font-mono text-[9px] font-bold text-emerald-700">
                                  20字建议
                                </span>
                              </div>
                              <div
                                style={{ left: `${DIALOGUE_HARD_OVERFLOW_LEN}em` }}
                                className="absolute inset-y-0 border-r border-dashed border-rose-500/75 text-[15px] sm:text-[17px]"
                              >
                                <span className="absolute right-1 top-0.5 rounded bg-rose-500/15 px-1 font-mono text-[9px] font-bold text-rose-700">
                                  24字警戒
                                </span>
                              </div>
                            </div>
                          )}

                          <div className="sczh-game-font relative min-h-[4.6rem] space-y-0.5 text-[15px] font-medium leading-[1.55] tracking-normal sm:text-[17px]">
                            {primaryLines.map((line, i) => {
                              const w = currentLine?.lineWidths[i] ?? 0;
                              const lineColor =
                                displayMode === 'jp' || currentLine?.isUntranslated
                                  ? 'text-slate-700'
                                  : w > DIALOGUE_HARD_OVERFLOW_LEN
                                    ? 'text-rose-700 underline decoration-rose-400 decoration-wavy'
                                    : w > (currentLine?.maxRecommendedWidth ?? 20)
                                      ? 'text-amber-900'
                                      : 'text-slate-900';
                              return (
                                <div key={i} className={`whitespace-pre-wrap break-words ${lineColor}`}>
                                  {line || '\u00A0'}
                                </div>
                              );
                            })}
                          </div>

                          {displayMode === 'bilingual' &&
                            currentLine?.textJp &&
                            !currentLine.isUntranslated && (
                              <div className="relative mt-2 border-t border-slate-200/90 pt-1.5 text-xs leading-relaxed text-slate-500">
                                <span className="mr-1.5 rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-slate-500">
                                  原文
                                </span>
                                {currentLine.textJp.replace(/\n/g, ' / ')}
                              </div>
                            )}

                          <div className="pointer-events-none absolute bottom-2 right-3 animate-bounce text-xs font-bold text-sky-500">
                            ▼
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  )}
                </div>

                {/* Live Line Editor (when editMode is ON) */}
                {editMode && currentLine && editorDoc && (
                  <LineEditor
                    line={currentLine}
                    isLineModified={modifiedIndices.has(currentLine.index)}
                    aiReference={currentAiRef}
                    translator={editorDoc.translator}
                    onChangeTrans={(next) => {
                      setLiveCloudConflict(null);
                      setEditorDoc((prev) => (prev ? applyLineEdit(prev, currentLine.index, next) : prev));
                      schedulePerformanceTextPatch(currentLine.index, next);
                    }}
                    onRevertLine={() => {
                      setEditorDoc((prev) => {
                        if (!prev) return prev;
                        const reverted = revertLineEdit(prev, currentLine.index);
                        schedulePerformanceTextPatch(
                          currentLine.index,
                          reverted.lines[currentLine.index]?.trans ?? '',
                        );
                        return reverted;
                      });
                    }}
                    onChangeTranslator={(next) => {
                      setEditorDoc((prev) => (prev ? updateDocTranslator(prev, next) : prev));
                    }}
                    onPrevLine={() => {
                      const target = Math.max(0, currentIndex - 1);
                      setCurrentIndex(target);
                      if (stageMode === 'performance') requestStageSeek(target);
                    }}
                    onNextLine={() => {
                      const target = Math.min(Math.max(0, totalLinesCount - 1), currentIndex + 1);
                      setCurrentIndex(target);
                      if (stageMode === 'performance') requestStageSeek(target);
                    }}
                    onNextUntranslated={handleJumpNextUntranslated}
                    onDownloadCsv={() => void handleSaveExport(true)}
                    onSaveLocalFile={() => void handleSaveExport(false)}
                    onSubmitToRepo={() => void handleSubmitEdited()}
                    isTauri={tauriDesktop}
                    localFilePath={localFilePath}
                    modifiedCount={modifiedCount}
                    translatedLines={liveTranslatedCount}
                    totalLines={totalLinesCount}
                    draftSavedTimeText={draftSavedAt ? formatClockTime(draftSavedAt) : null}
                    submitPermission={submitPermission}
                    checkingSubmit={checkingSubmit}
                    contactAdminUrl={contactAdminUrl}
                    onCopyOriginal={() => {
                      void navigator.clipboard
                        ?.writeText(currentLine.textJp)
                        .then(() => onToast('已复制当前句日文原文'))
                        .catch(() => onToast('复制失败，请手动选中复制'));
                    }}
                    glossaryAnalysis={currentGlossary}
                    customGlossary={customGlossary}
                    onAddCustomGlossary={handleAddCustomGlossary}
                    onRemoveCustomGlossary={handleRemoveCustomGlossary}
                    autoFocusOnLineChange={stageMode !== 'performance'}
                  />
                )}

                {/* Playback & Scrubber Controls */}
                <div className="ag-glass mt-2.5 space-y-2 rounded-2xl p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={currentIndex <= 0}
                        onClick={() => {
                          setAutoPlaying(false);
                          const target = Math.max(0, currentIndex - 1);
                          setCurrentIndex(target);
                          if (stageMode === 'performance') requestStageSeek(target);
                        }}
                        className="ag-glass-pill inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white/80 disabled:opacity-40 dark:text-slate-200"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        上一句
                      </button>
                      {!editMode && stageMode === 'quick' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setAutoPlaying((v) => !v)}
                            className="ag-accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white"
                          >
                            {autoPlaying ? (
                              <Pause className="h-3.5 w-3.5" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                            {autoPlaying ? '暂停自动' : '自动播放'}
                          </button>
                          <select
                            value={autoSpeedMs}
                            onChange={(e) => setAutoSpeedMs(Number(e.target.value))}
                            className="ag-glass-input rounded-xl px-2 py-1.5 text-xs text-slate-700 dark:text-slate-200"
                            title="自动播放间隔"
                          >
                            <option value={1500}>1.5s/句</option>
                            <option value={2500}>2.5s/句</option>
                            <option value={4000}>4.0s/句</option>
                          </select>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={currentIndex >= parsed.lines.length - 1}
                        onClick={() => {
                          setAutoPlaying(false);
                          const target = Math.min(parsed.lines.length - 1, currentIndex + 1);
                          setCurrentIndex(target);
                          if (stageMode === 'performance') requestStageSeek(target);
                        }}
                        className="ag-glass-pill inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white/80 disabled:opacity-40 dark:text-slate-200"
                      >
                        下一句
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      {editMode && (
                        <button
                          type="button"
                          onClick={handleJumpNextUntranslated}
                          className="ag-glass-pill inline-flex items-center gap-1 rounded-xl border border-sky-400/40 px-2.5 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
                        >
                          <SkipForward className="h-3.5 w-3.5" />
                          下一未译 ({parsed.stats.missingCount})
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleJumpNextIssue}
                      className="ag-glass-pill inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      跳至下一问题句 ({parsed.stats.warningLineCount})
                    </button>
                  </div>

                  {/* Progress Scrubber */}
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, parsed.lines.length - 1)}
                      value={currentIndex}
                      onChange={(e) => {
                        setAutoPlaying(false);
                        const target = Number(e.target.value);
                        setCurrentIndex(target);
                        if (stageMode === 'performance') requestStageSeek(target);
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-sky-500"
                    />
                    <span className="w-16 text-right font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      L{currentLine?.csvLineNo ?? '-'}
                    </span>
                  </div>

                  {/* Current Line Lint Diagnostics */}
                  {currentLine &&
                    (currentLine.issues.length > 0 ||
                      currentLine.isTooManyLines ||
                      currentLine.isUntranslated) && (
                      <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                        <div className="font-bold">
                          当前句（CSV 第 {currentLine.csvLineNo} 行）体检提示：
                        </div>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {currentLine.isUntranslated && <li>该句 trans 列为空，存在漏译。</li>}
                          {currentLine.isTooManyLines && (
                            <li>
                              译文共 {currentLine.zhLines.length} 行，超过游戏对话框架标准{' '}
                              {DIALOGUE_MAX_LINES} 行，可能遮挡底部文字。
                            </li>
                          )}
                          {currentLine.issues.map((iss, k) => (
                            <li key={k}>
                              [{iss.rule}] {iss.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>
              </div>
            )}
          </div>

          {/* Right Sidebar: Full Transcript & Quick QA Navigator */}
          <TranscriptSidebar
            parsed={parsed}
            filteredLines={filteredLines}
            currentIndex={currentIndex}
            lineFilter={lineFilter}
            onChangeFilter={setLineFilter}
            onSelectLine={(idx) => {
              setAutoPlaying(false);
              setCurrentIndex(idx);
              if (stageMode === 'performance') requestStageSeek(idx);
            }}
            activeRowRef={activeRowRef}
            modifiedIndices={modifiedIndices}
            glossaryWarningIndices={glossaryWarningIndices}
            editMode={editMode}
          />
        </div>
      </div>

      <VideoExportModal
        open={videoExportOpen && canShowVideoExport}
        infoPath={resolvedInfoPath}
        title={payload.title}
        fileStem={
          resolvedCatalogStory
            ? `${resolvedCatalogStory.storyId}_${resolvedCatalogStory.title}`
            : payload.title
        }
        lines={editorDoc?.lines ?? []}
        settings={settings}
        allowChineseTrans={videoExportPermission.allowChineseTrans}
        chineseRestrictReason={videoExportPermission.reason}
        onClose={() => setVideoExportOpen(false)}
        onToast={onToast}
      />
    </div>
  );
}
