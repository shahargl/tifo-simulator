import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { withBase } from '../base-path';
import type { LightMode } from '../render/scene';
import { mountStadiumController, type StadiumController } from '../simulator/controller';
import type { StandSide } from '../spec/types';
import type { CompileResult } from '../tifo/primitives/compiler';
import {
  createFireworksPreset,
  createPyroPreset,
  createSmokePreset,
  STUDIO_CAPS,
  type BlueprintElement,
  type ClubCrestId,
  type PyroPatternId,
  type TifoBlueprint,
} from '../tifo/primitives/schema';
import type { SpanRegionQuery } from '../tifo/primitives/stand-address';
import { ReelExport } from './ReelExport';
import { applyStudioOps } from './apply-ops';
import { loadDraft, revokeUnusedBlobUrls, saveDraft } from './drafts';
import {
  imageBlobUrlToVisionDataUrl,
  imageUrlToPhotoMosaic,
  prepareLocalImage,
  type UploadedLocalImage,
} from './image-tools';
import { decodeBlueprintFromHash, encodeBlueprintForHash, parseBlueprintJson } from './share-link';
import {
  clubPaletteFor,
  createQuickElement,
  examplePromptsForStadium,
  makeStarterPresets,
  primaryStandFor,
  type QuickElementKind,
  REGION_LABELS_HE,
  STAND_LABELS_HE,
  standLabelsFromSpec,
} from './presets';
import type { StudioChatResponse } from './server/chat-handler';

type StudioTab = 'ai' | 'layers';
type BrushTool = 'orbit' | 'move' | 'flare' | 'strobe';

const CLUB_CREST_OPTIONS: readonly { id: ClubCrestId; labelHe: string }[] = [
  { id: 'hapoel-tel-aviv', labelHe: 'הפועל תל אביב' },
  { id: 'maccabi-tel-aviv', labelHe: 'מכבי תל אביב' },
  { id: 'beitar-jerusalem', labelHe: 'בית״ר ירושלים' },
  { id: 'maccabi-haifa', labelHe: 'מכבי חיפה' },
  { id: 'hapoel-beer-sheva', labelHe: 'הפועל באר שבע' },
  { id: 'maccabi-netanya', labelHe: 'מכבי נתניה' },
  { id: 'hapoel-haifa', labelHe: 'הפועל חיפה' },
  { id: 'hapoel-jerusalem', labelHe: 'הפועל ירושלים' },
  { id: 'ironi-kiryat-shmona', labelHe: 'עירוני קריית שמונה' },
];

const PYRO_PATTERN_LABELS_HE: Record<PyroPatternId, string> = {
  'front-line': 'לכל אורך היציע (חזית)',
  'top-row': 'שורה עליונה (מעל דגל)',
  edges: 'בקצוות (שני הצדדים)',
  'left-edge': 'קצה שמאל בלבד',
  'right-edge': 'קצה ימין בלבד',
  perimeter: 'מסביב לכל היציע (היקף)',
  scattered: 'מפוזרים בכל היציע',
  text: 'בצורת כיתוב / טקסט (לדוגמה UH99)',
  points: 'מוקדים מדויקים (עיניים / נקודות)',
};

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  badges?: string[];
  imagePreview?: { name: string; blobUrl: string };
  isError?: boolean;
}

const STADIUM_OPTIONS = [
  { stadium: 'bloomfield', tenant: 'hapoel', labelHe: 'בלומפילד · הפועל תל אביב' },
  { stadium: 'bloomfield', tenant: 'maccabi', labelHe: 'בלומפילד · מכבי תל אביב' },
  { stadium: 'teddy', tenant: undefined, labelHe: 'אצטדיון טדי · ירושלים' },
  { stadium: 'sammy-ofer', tenant: undefined, labelHe: 'סמי עופר · חיפה' },
] as const;

const KIND_LABELS_HE: Record<string, string> = {
  frontBanner: 'שלט חזית',
  manuela: 'מנואלה',
  dropBanner: 'דגל פריסה',
  cards: 'פלקטים',
  handFlags: 'דגלונים',
  pyro: 'אבוקות / פלאשים',
  fireworks: 'זיקוקים',
  smoke: 'עשן',
  streamers: 'סרטים',
};

const SESSION_KEY_STORAGE = 'tifo_studio_dev_openai_key';

function readStudioParams(): { stadium: string; tenant?: string } {
  const q = new URLSearchParams(location.search);
  return {
    stadium: q.get('stadium') || 'bloomfield',
    tenant: q.get('tenant') || undefined,
  };
}

function getApiBase(): string {
  const envBase = (import.meta.env.VITE_STUDIO_API_BASE as string | undefined)?.trim();
  return envBase ? envBase.replace(/\/+$/, '') : '';
}

export function StudioApp() {
  const initialParams = useMemo(readStudioParams, []);
  const [stadiumId, setStadiumId] = useState(initialParams.stadium);
  const [tenantId, setTenantId] = useState<string | undefined>(initialParams.tenant);

  const [isDesktop, setIsDesktop] = useState(() => window.innerWidth >= 1024);
  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<StadiumController | null>(null);

  const [loadPct, setLoadPct] = useState(0);
  const [loadLabel, setLoadLabel] = useState('טוען את האצטדיון…');
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeStand, setActiveStand] = useState<StandSide>('north');
  const [activeTier, setActiveTier] = useState<'all' | 'upper-tier' | 'lower-tier'>('all');
  const [cameraFocus, setCameraFocus] = useState<StandSide | 'aerial' | 'midfield'>('aerial');
  const [activeGate, setActiveGate] = useState<string | null>(null);
  const [availableStands, setAvailableStands] = useState<readonly StandSide[]>(['north', 'east', 'south', 'west']);
  const [standLabels, setStandLabels] = useState<Record<StandSide, string>>(STAND_LABELS_HE);
  const [activeTab, setActiveTab] = useState<StudioTab>('ai');
  const [layerStandFilter, setLayerStandFilter] = useState<StandSide | 'all'>('all');
  const [brushTool, setBrushTool] = useState<BrushTool>('orbit');
  const [hoveredElementId, setHoveredElementId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; elementId: string } | null>(null);
  const isPaintingRef = useRef(false);
  const isDraggingOrbitRef = useRef(false);
  const orbitDownRef = useRef<{ x: number; y: number } | null>(null);
  const lastOrbitTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const dragMoveRef = useRef<{ elementId: string; stand: StandSide; startU: number; initSpan: [number, number] } | null>(null);
  const lastPaintMsRef = useRef(0);
  const lastHoverMsRef = useRef(0);
  const blueprintRef = useRef<TifoBlueprint | null>(null);
  const lastImageRef = useRef<UploadedLocalImage | null>(null);

  const [blueprint, setBlueprint] = useState<TifoBlueprint | null>(null);
  const [undoStack, setUndoStack] = useState<TifoBlueprint[]>([]);
  const [redoStack, setRedoStack] = useState<TifoBlueprint[]>([]);
  const [stats, setStats] = useState<CompileResult['stats'] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [showState, setShowState] = useState<{ time: number; playing: boolean }>({ time: 0, playing: false });
  const [saveStamp, setSaveStamp] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingImage, setPendingImage] = useState<UploadedLocalImage | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [dropModalImg, setDropModalImg] = useState<UploadedLocalImage | null>(null);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [shareModal, setShareModal] = useState<{
    open: boolean;
    reel?: boolean;
    thumb?: string;
    copied?: boolean;
    linkCopied?: boolean;
    linkWarning?: string;
    importOpen?: boolean;
    importText?: string;
    importError?: string;
  }>({ open: false });

  // OpenAI dev key support (sessionStorage only, used only when running on localhost Vite dev server)
  const isLocalDev = import.meta.env.DEV;
  const [devApiKey, setDevApiKey] = useState(() => {
    if (!isLocalDev) return '';
    try {
      return sessionStorage.getItem(SESSION_KEY_STORAGE) || '';
    } catch {
      return '';
    }
  });
  const [needsApiKey, setNeedsApiKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const applySeqRef = useRef(0);
  const applyInFlightRef = useRef(false);
  const [appliedElements, setAppliedElements] = useState<TifoBlueprint['elements']>();
  const pendingBpRef = useRef<TifoBlueprint | null>(null);
  const sharedBlueprintRef = useRef<TifoBlueprint | null>(null);

  const club = useMemo(() => clubPaletteFor(stadiumId, tenantId), [stadiumId, tenantId]);
  const shellThemeStyle = useMemo(() => {
    const activePrimary =
      blueprint && blueprint.stadium === stadiumId && (blueprint.tenant ?? undefined) === tenantId
        ? blueprint.palette[0]?.color
        : undefined;
    const hex = (activePrimary || club.primary).replace('#', '');
    const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
    const pr = Number.parseInt(full.slice(0, 2), 16);
    const pg = Number.parseInt(full.slice(2, 4), 16);
    const pb = Number.parseInt(full.slice(4, 6), 16);
    const r = Number.isNaN(pr) ? 211 : pr;
    const g = Number.isNaN(pg) ? 18 : pg;
    const b = Number.isNaN(pb) ? 31 : pb;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return {
      '--st-accent': `#${full}`,
      '--st-accent-rgb': `${r}, ${g}, ${b}`,
      '--st-accent-fg': lum > 0.62 ? '#101218' : '#ffffff',
    } as React.CSSProperties;
  }, [blueprint, stadiumId, tenantId, club.primary]);
  const presets = useMemo(() => makeStarterPresets(stadiumId, tenantId), [stadiumId, tenantId]);
  const cleanOnSwitchRef = useRef(false);
  const examplePrompts = useMemo(
    () => examplePromptsForStadium(stadiumId, tenantId, standLabels),
    [stadiumId, tenantId, standLabels],
  );

  // Poll live timeline clock when the active blueprint defines a timed multi-stage `show`
  useEffect(() => {
    if (!ready || !blueprint?.show) return;
    const sync = () => {
      const p = controllerRef.current?.getShowPlayer();
      if (!p) return;
      setShowState({ time: p.time(), playing: p.playing() });
    };
    sync();
    const id = window.setInterval(sync, 180);
    return () => window.clearInterval(id);
  }, [ready, blueprint?.show]);

  // Count elements per stand for the interactive mini stadium bowl map
  const standCounts = useMemo(() => {
    const counts: Record<StandSide, number> = { north: 0, east: 0, south: 0, west: 0 };
    if (!blueprint) return counts;
    for (const el of blueprint.elements) {
      if (el.hidden) continue;
      const s = el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand;
      if (s) counts[s]++;
    }
    return counts;
  }, [blueprint]);

  const activeStandsCount = useMemo(
    () => (Object.values(standCounts).filter((n) => n > 0).length),
    [standCounts],
  );

  // Compile and hot-swap blueprint into the live 3D engine (latest-wins coalescing for smooth 60fps dragging)
  const flushBlueprintTo3D = useCallback(async () => {
    if (applyInFlightRef.current) return;
    applyInFlightRef.current = true;
    try {
      while (pendingBpRef.current) {
        const next = pendingBpRef.current;
        pendingBpRef.current = null;
        const ctrl = controllerRef.current;
        if (!ctrl) break;
        const seq = ++applySeqRef.current;
        try {
          const res = await ctrl.applyBlueprint(next, true);
          if (seq === applySeqRef.current) {
            setAppliedElements(next.elements);
            setStats(res.stats);
            setWarnings(res.warnings);
          }
        } catch (err) {
          if (seq === applySeqRef.current) {
            setWarnings([err instanceof Error ? err.message : String(err)]);
          }
        }
        // Only persist once the drag/burst settles (no newer pending blueprint queued)
        if (!pendingBpRef.current) {
          const liveBlobs = new Set<string>();
          if (lastImageRef.current?.blobUrl.startsWith('blob:')) {
            liveBlobs.add(lastImageRef.current.blobUrl);
          }
          for (const el of next.elements) {
            if (el.proceduralBanner?.artwork.source === 'image' && el.proceduralBanner.artwork.url.startsWith('blob:')) {
              liveBlobs.add(el.proceduralBanner.artwork.url);
            }
          }
          void saveDraft(stadiumId, tenantId, next).then(() => {
            setSaveStamp(new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }));
          });
          revokeUnusedBlobUrls(liveBlobs);
        }
      }
    } finally {
      applyInFlightRef.current = false;
    }
  }, [stadiumId, tenantId]);

  const syncBlueprintTo3D = useCallback(
    async (next: TifoBlueprint, recordUndo: boolean) => {
      if (!controllerRef.current) return;
      if (recordUndo && blueprintRef.current) {
        const prev = blueprintRef.current;
        setUndoStack((h) => [...h.slice(-24), prev]);
        setRedoStack([]);
      }
      setBlueprint(next);
      pendingBpRef.current = next;
      await flushBlueprintTo3D();
    },
    [flushBlueprintTo3D],
  );

  // Decode shared #bp=... URL hash once on initial mount (switches stadium/club if needed)
  useEffect(() => {
    if (!location.hash.includes('bp=')) return;
    let active = true;
    void decodeBlueprintFromHash(location.hash).then((decoded) => {
      if (!active || !decoded) return;
      sharedBlueprintRef.current = decoded;
      if (decoded.stadium !== stadiumId || (decoded.tenant ?? undefined) !== tenantId) {
        setStadiumId(decoded.stadium);
        setTenantId(decoded.tenant ?? undefined);
      } else if (controllerRef.current) {
        sharedBlueprintRef.current = null;
        void syncBlueprintTo3D(
          { ...decoded, stadiumGeometryVersion: controllerRef.current.geometryVersion },
          true,
        );
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mount / remount 3D stadium on stadium or tenant change (works on both desktop editor and mobile 3D viewer)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    pendingBpRef.current = null;

    setReady(false);
    setLoadError(null);
    setLoadPct(5);
    setLoadLabel('טוען את האצטדיון…');
    setBlueprint(null);
    setUndoStack([]);
    setRedoStack([]);
    setStats(null);
    setWarnings([]);

    void (async () => {
      try {
        const ctrl = await mountStadiumController({
          canvas,
          stadium: stadiumId,
          tenant: tenantId,
          lighting: 'night',
          deferInitialCast: true,
          onProgress: (pct, label) => {
            if (!cancelled) {
              setLoadPct(pct);
              setLoadLabel(label);
            }
          },
        });
        if (cancelled) {
          ctrl.dispose();
          return;
        }
        controllerRef.current = ctrl;
        setAvailableStands(ctrl.stands);
        const labels = standLabelsFromSpec(ctrl.spec);
        setStandLabels(labels);
        const primary = primaryStandFor(stadiumId, tenantId, ctrl.stands);
        setActiveStand(primary);

        const switched = cleanOnSwitchRef.current;
        cleanOnSwitchRef.current = false;
        const hashBp =
          !switched && !sharedBlueprintRef.current && location.hash.includes('bp=')
            ? await decodeBlueprintFromHash(location.hash)
            : null;
        const candidateShared = sharedBlueprintRef.current ?? hashBp;
        const sharedBp =
          candidateShared &&
          candidateShared.stadium === stadiumId &&
          (candidateShared.tenant ?? undefined) === tenantId
            ? candidateShared
            : null;
        if (sharedBp) sharedBlueprintRef.current = null;
        const presetParam = switched || sharedBp ? null : new URLSearchParams(location.search).get('preset');
        const requestedPreset = presetParam ? presets.find((p) => p.id === presetParam) : null;
        const draft = switched || sharedBp || requestedPreset ? null : await loadDraft(stadiumId, tenantId);
        const cleanPreset = presets.find((p) => p.id === 'clean-canvas') ?? presets[0];
        const starter = switched ? cleanPreset : (requestedPreset ?? presets[0]);
        const targetClub = clubPaletteFor(stadiumId, tenantId);
        const draftMatchesClub =
          draft &&
          draft.blueprint.stadium === stadiumId &&
          (draft.blueprint.tenant ?? undefined) === tenantId;
        const builtStarter = starter.build({
          stadium: stadiumId,
          tenantId,
          geometryVersion: ctrl.geometryVersion,
          stand: primary,
          availableStands: ctrl.stands,
          resolveSpan: ctrl.resolveSpan,
        });
        const initialBp: TifoBlueprint = sharedBp
          ? { ...sharedBp, stadiumGeometryVersion: ctrl.geometryVersion }
          : draftMatchesClub
            ? { ...draft.blueprint, stadiumGeometryVersion: ctrl.geometryVersion }
            : {
                ...builtStarter,
                tenant: tenantId,
                palette: builtStarter.palette?.length
                  ? builtStarter.palette
                  : [
                      { id: 'primary', color: targetClub.primary },
                      { id: 'secondary', color: targetClub.secondary },
                      { id: 'accent', color: targetClub.accent },
                    ],
              };
        if (switched) {
          void saveDraft(stadiumId, tenantId, initialBp);
        }

        const sharedCam =
          sharedBp && sharedBp.stands.length === 1
            ? sharedBp.stands[0]
            : sharedBp && sharedBp.stands.length > 1
              ? 'aerial'
              : null;
        const initialCam = sharedCam ?? (switched || draftMatchesClub ? primary : (starter.initialCamera ?? primary));
        if (sharedCam && sharedCam !== 'aerial') setActiveStand(sharedCam);
        setCameraFocus(initialCam);
        ctrl.focusStand(initialCam, true);

        if (!cancelled) {
          setLoadPct(92);
          setLoadLabel('מרכיב את התפאורה…');
        }
        const compiled = await ctrl.applyBlueprint(initialBp, true);
        if (cancelled) return;
        setAppliedElements(initialBp.elements);
        setBlueprint(initialBp);
        setStats(compiled.stats);
        setWarnings(compiled.warnings);
        setSelectedLayerId(initialBp.elements[0]?.id ?? null);
        setMessages([
          {
            id: 'welcome',
            role: 'assistant',
            text: `${ctrl.spec.name.he} מוכן ב־360° (${ctrl.stands.map((s) => labels[s]).join(' · ')}). תאר את התפאורה שבראש שלך, לחץ על יציע במפה כדי להתמקד בו, או צבע אבוקות ופלאשים ישירות על היציע.`,
          },
        ]);
        setLoadPct(100);
        setLoadLabel('מוכן!');
        setReady(true);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      pendingBpRef.current = null;
      controllerRef.current?.dispose();
      controllerRef.current = null;
      revokeUnusedBlobUrls();
    };
  }, [stadiumId, tenantId, presets]);

  const handleUndo = useCallback(() => {
    if (!undoStack.length || !blueprint) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((h) => h.slice(0, -1));
    setRedoStack((f) => [blueprint, ...f]);
    void syncBlueprintTo3D(prev, false);
  }, [undoStack, blueprint, syncBlueprintTo3D]);

  const handleRedo = useCallback(() => {
    if (!redoStack.length || !blueprint) return;
    const next = redoStack[0];
    setRedoStack((f) => f.slice(1));
    setUndoStack((h) => [...h, blueprint]);
    void syncBlueprintTo3D(next, false);
  }, [redoStack, blueprint, syncBlueprintTo3D]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleFocus = useCallback(
    (target: StandSide | 'aerial' | 'midfield', gateId?: string) => {
      setCameraFocus(target);
      setActiveGate(target === 'aerial' || target === 'midfield' ? null : (gateId ?? null));
      controllerRef.current?.focusStand(target, false, target === 'midfield' ? activeStand : gateId);
      if (target !== 'aerial' && target !== 'midfield') {
        setActiveStand((prev) => {
          if (prev !== target) setActiveTier('all');
          return target;
        });
      }
    },
    [activeStand],
  );

  const handleSaveDevKey = useCallback(() => {
    const trimmed = keyDraft.trim();
    if (!trimmed.startsWith('sk-')) return;
    setDevApiKey(trimmed);
    setKeyDraft('');
    setNeedsApiKey(false);
    try {
      sessionStorage.setItem(SESSION_KEY_STORAGE, trimmed);
    } catch {
      /* ignore */
    }
  }, [keyDraft]);

  // Real OpenAI GPT AI Director call via /api/studio/chat (with GPT-4o Vision for attached/pasted images!)
  const handleSendPrompt = useCallback(
    async (rawText?: string, overrideImage?: UploadedLocalImage) => {
      const prompt = (rawText ?? inputText).trim();
      const ctrl = controllerRef.current;
      const incomingImg = overrideImage ?? pendingImage;
      if ((!prompt && !incomingImg) || !ctrl || !blueprint || busy) return;

      const userText = prompt || `הלבש את "${incomingImg?.name}" על ${standLabels[activeStand]}`;
      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: userText,
        ...(incomingImg ? { imagePreview: { name: incomingImg.name, blobUrl: incomingImg.blobUrl } } : {}),
      };
      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      setInputText('');
      if (incomingImg) lastImageRef.current = incomingImg;
      const effectiveImg = incomingImg ?? lastImageRef.current;
      const hasBlueprintImage = blueprint.elements.some((e) => e.proceduralBanner?.artwork.source === 'image');
      setPendingImage(null);
      setBusy(true);

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (isLocalDev && devApiKey) headers['x-openai-key'] = devApiKey;
        const attachedImageDataUrl = effectiveImg
          ? await imageBlobUrlToVisionDataUrl(effectiveImg.blobUrl, 768)
          : null;

        const resp = await fetch(`${getApiBase()}/api/studio/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            messages: nextHistory
              .filter((m) => !m.isError)
              .map((m) => ({ role: m.role, content: m.text })),
            blueprint,
            aiContext: ctrl.aiContext,
            activeStand,
            activeTier,
            hasAttachedImage: Boolean(effectiveImg || hasBlueprintImage),
            ...(attachedImageDataUrl ? { attachedImageDataUrl } : {}),
          }),
        });

        const data = (await resp.json().catch(() => ({}))) as Partial<StudioChatResponse> & {
          error?: string;
          code?: string;
        };

        if (resp.status === 503 && data.code === 'MISSING_API_KEY') {
          setNeedsApiKey(true);
          setMessages((m) => [
            ...m,
            {
              id: `k-${Date.now()}`,
              role: 'assistant',
              isError: true,
              text: 'כדי להפעיל את במאי ה־AI (OpenAI GPT), הזן מפתח API למטה או הגדר OPENAI_API_KEY בקובץ .env.local. בינתיים אפשר גם לבנות ולערוך כל אחד מ־4 היציעים ידנית בטאב "שכבות".',
            },
          ]);
          return;
        }

        if (resp.status === 405 && !getApiBase()) {
          throw new Error(
            'במאי ה־AI דורש שרת Backend (בגרסה הסטטית ב־GitHub Pages יש להגדיר את המשתנה VITE_STUDIO_API_BASE לכתובת שרת Vercel). בינתיים עריכת השכבות, צביעת אבוקות ופלאשים ושיתוף קישורים עובדים מלא!',
          );
        }

        if (!resp.ok) {
          throw new Error(data.error || `שגיאת שרת (${resp.status})`);
        }

        const ops = Array.isArray(data.ops) ? data.ops : [];
        let badges: string[] = [];
        if (ops.length > 0) {
          const applied = await applyStudioOps({
            ops,
            current: blueprint,
            resolveSpan: ctrl.resolveSpan,
            resolveBalconyFascia: ctrl.resolveBalconyFascia,
            club,
            standLabels,
            attachedImage: effectiveImg,
          });
          badges = applied.summariesHe;
          if (applied.focusTarget) handleFocus(applied.focusTarget);
          await syncBlueprintTo3D(applied.blueprint, true);
        }

        setMessages((m) => [
          ...m,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.reply || 'התפאורה עודכנה!',
            badges,
          },
        ]);
      } catch (err) {
        setMessages((m) => [
          ...m,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            isError: true,
            text: `לא הצלחתי להשלים את הבקשה: ${err instanceof Error ? err.message : String(err)}`,
          },
        ]);
      } finally {
        setBusy(false);
      }
    },
    [inputText, pendingImage, blueprint, busy, messages, activeStand, standLabels, isLocalDev, devApiKey, club, handleFocus, syncBlueprintTo3D],
  );

  const handleFileChosen = useCallback(async (file: File, openModal: boolean) => {
    try {
      const prepared = await prepareLocalImage(file);
      lastImageRef.current = prepared;
      if (openModal) setDropModalImg(prepared);
      else setPendingImage(prepared);
    } catch (err) {
      setWarnings([err instanceof Error ? err.message : String(err)]);
    }
  }, []);

  // Global Ctrl+V / Cmd+V image paste: attach directly to chat when typing/on AI tab, or open quick placement modal elsewhere
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!ready) return;
      const items = e.clipboardData?.items;
      if (!items?.length) return;
      let imageFile: File | null = null;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          imageFile = item.getAsFile();
          if (imageFile) break;
        }
      }
      if (!imageFile) return;
      e.preventDefault();
      const target = e.target as HTMLElement | null;
      const inComposer = Boolean(target?.closest('.st-composer'));
      const inOtherInput = !inComposer && Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'));
      if (inOtherInput) return;
      const attachToChat = inComposer || activeTab === 'ai';
      const namedFile =
        imageFile.name && imageFile.name !== 'image.png'
          ? imageFile
          : new File([imageFile], `pasted-${Date.now().toString(36)}.png`, { type: imageFile.type || 'image/png' });
      void handleFileChosen(namedFile, !attachToChat);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [ready, activeTab, handleFileChosen]);

  const applyDroppedImageAs = useCallback(
    async (mode: 'dropBanner' | 'frontBanner' | 'mosaic') => {
      const ctrl = controllerRef.current;
      if (!ctrl || !blueprint || !dropModalImg) return;
      const span = ctrl.resolveSpan(activeStand, 'all');
      const next = structuredClone(blueprint);
      if (!next.stands.includes(activeStand)) next.stands.push(activeStand);

      if (mode === 'mosaic') {
        const { grid, mergedPalette } = await imageUrlToPhotoMosaic(dropModalImg.blobUrl, next.palette, 296, 72, 3.1);
        next.palette = mergedPalette;
        // Clear old cards/flags AND blocking dropBanners/manuelas on this stand so the new card mosaic is unobstructed
        next.elements = next.elements.filter(
          (e) =>
            !(
              e.stand === activeStand &&
              (e.kind === 'cards' || e.kind === 'handFlags' || e.kind === 'dropBanner' || e.kind === 'manuela')
            ),
        );
        const el: BlueprintElement = {
          id: `mosaic-${activeStand}-${Date.now().toString(36)}`,
          kind: 'cards',
          stand: activeStand,
          colors: grid.palette,
          proceduralSeats: { mode: 'rleMosaic', stand: activeStand, where: span.where, grid },
        };
        next.elements.push(el);
        setSelectedLayerId(el.id);
      } else {
        const el = createQuickElement(mode, {
          stand: activeStand,
          region: 'all',
          resolveSpan: ctrl.resolveSpan,
          club,
          existingIds: new Set(next.elements.map((e) => e.id)),
          imageBlobUrl: dropModalImg.blobUrl,
        });
        next.elements.push(el);
        setSelectedLayerId(el.id);
      }

      setDropModalImg(null);
      handleFocus(activeStand);
      await syncBlueprintTo3D(next, true);
      setActiveTab('layers');
    },
    [activeStand, blueprint, club, dropModalImg, handleFocus, syncBlueprintTo3D],
  );

  const handleSwitchStadium = useCallback((nextStadium: string, nextTenant?: string) => {
    const url = new URL(location.href);
    url.searchParams.set('stadium', nextStadium);
    if (nextTenant) url.searchParams.set('tenant', nextTenant);
    else url.searchParams.delete('tenant');
    url.searchParams.delete('preset');
    window.history.replaceState(window.history.state, '', url.href);
    cleanOnSwitchRef.current = true;
    setBlueprint(null);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedLayerId(null);
    setHoveredElementId(null);
    setActiveGate(null);
    setActiveTier('all');
    setLayerStandFilter('all');
    setCtxMenu(null);
    setBrushTool('orbit');
    setPendingImage(null);
    lastImageRef.current = null;
    setMessages([]);
    setStadiumId(nextStadium);
    setTenantId(nextTenant);
  }, []);

  const handleApplyPreset = useCallback(
    (presetId: string) => {
      const ctrl = controllerRef.current;
      const preset = presets.find((p) => p.id === presetId);
      if (!ctrl || !preset) return;
      const built: TifoBlueprint = {
        ...preset.build({
          stadium: stadiumId,
          tenantId,
          geometryVersion: ctrl.geometryVersion,
          stand: activeStand,
          availableStands,
          resolveSpan: ctrl.resolveSpan,
        }),
        tenant: tenantId,
      };
      if (preset.initialCamera) handleFocus(preset.initialCamera);
      setSelectedLayerId(built.elements[0]?.id ?? null);
      void syncBlueprintTo3D(built, true);
    },
    [presets, stadiumId, tenantId, activeStand, availableStands, handleFocus, syncBlueprintTo3D],
  );

  const handleLightingChange = useCallback(
    (mode: LightMode) => {
      if (!blueprint) return;
      void syncBlueprintTo3D({ ...blueprint, lighting: mode }, true);
    },
    [blueprint, syncBlueprintTo3D],
  );

  const standHasTwoTiers = useMemo(() => {
    if (!ready || !controllerRef.current) return false;
    const lo = controllerRef.current.resolveSpan(activeStand, 'lower-tier').where.blocks ?? [];
    const hi = controllerRef.current.resolveSpan(activeStand, 'upper-tier').where.blocks ?? [];
    if (!lo.length || !hi.length) return false;
    const loSet = new Set(lo);
    return hi.some((b) => !loSet.has(b));
  }, [ready, activeStand, stadiumId]);

  const handleAddElement = useCallback(
    (kind: QuickElementKind, allStands = false) => {
      const ctrl = controllerRef.current;
      if (!ctrl || !blueprint) return;
      const targets: StandSide[] = allStands ? [...availableStands] : [activeStand];
      if (blueprint.elements.length + targets.length > STUDIO_CAPS.maxElements) {
        setWarnings([`הגעת למקסימום של ${STUDIO_CAPS.maxElements} שכבות בתפאורה.`]);
        return;
      }
      const next = structuredClone(blueprint);
      let lastId = selectedLayerId;
      for (const st of targets) {
        if (!next.stands.includes(st)) next.stands.push(st);
        const region: SpanRegionQuery =
          !allStands && activeTier !== 'all'
            ? activeTier
            : kind === 'frontBanner'
              ? 'left-half'
              : kind === 'dropBanner'
                ? 'center'
                : 'all';
        const targetBlocks = ctrl.resolveSpan(st, region).where.blocks;
        if (kind === 'cards' || kind === 'handFlags') {
          next.elements = next.elements.filter((e) => {
            if (e.stand !== st || (e.kind !== 'cards' && e.kind !== 'handFlags')) return true;
            const prevBlocks = e.proceduralSeats?.where?.blocks;
            if (!prevBlocks?.length || !targetBlocks?.length) return false;
            const prevSet = new Set(prevBlocks);
            return !targetBlocks.some((b) => prevSet.has(b));
          });
        }
        const el = createQuickElement(kind, {
          stand: st,
          region,
          resolveSpan: ctrl.resolveSpan,
          club,
          existingIds: new Set(next.elements.map((e) => e.id)),
        });
        next.elements.push(el);
        lastId = el.id;
      }
      setSelectedLayerId(lastId);
      if (allStands) handleFocus('aerial');
      void syncBlueprintTo3D(next, true);
    },
    [activeStand, activeTier, availableStands, blueprint, club, handleFocus, selectedLayerId, syncBlueprintTo3D],
  );

  const updateElement = useCallback(
    (id: string, updater: (el: BlueprintElement, ctrl: StadiumController) => BlueprintElement) => {
      const ctrl = controllerRef.current;
      if (!ctrl || !blueprint) return;
      const next = structuredClone(blueprint);
      const idx = next.elements.findIndex((e) => e.id === id);
      if (idx < 0) return;
      next.elements[idx] = updater(next.elements[idx], ctrl);
      const st = next.elements[idx].stand;
      if (st && !next.stands.includes(st)) next.stands.push(st);
      void syncBlueprintTo3D(next, true);
    },
    [blueprint, syncBlueprintTo3D],
  );

  const removeElement = useCallback(
    (id: string) => {
      if (!blueprint) return;
      const next: TifoBlueprint = { ...blueprint, elements: blueprint.elements.filter((e) => e.id !== id) };
      if (selectedLayerId === id) setSelectedLayerId(next.elements[0]?.id ?? null);
      if (hoveredElementId === id) setHoveredElementId(null);
      setCtxMenu((m) => (m?.elementId === id ? null : m));
      void syncBlueprintTo3D(next, true);
    },
    [blueprint, hoveredElementId, selectedLayerId, syncBlueprintTo3D],
  );

  const handleStartClean = useCallback(() => {
    if (!blueprint) return;
    const next: TifoBlueprint = {
      ...blueprint,
      tenant: tenantId,
      palette: [
        { id: 'primary', color: club.primary },
        { id: 'secondary', color: club.secondary },
        { id: 'accent', color: club.accent },
      ],
      elements: [],
    };
    setSelectedLayerId(null);
    setHoveredElementId(null);
    setCtxMenu(null);
    void syncBlueprintTo3D(next, true);
  }, [blueprint, club, tenantId, syncBlueprintTo3D]);

  const toggleElementHidden = useCallback(
    (id: string) => {
      if (!blueprint) return;
      const next = structuredClone(blueprint);
      const target = next.elements.find((e) => e.id === id);
      if (!target) return;
      target.hidden = !target.hidden;
      void syncBlueprintTo3D(next, true);
    },
    [blueprint, syncBlueprintTo3D],
  );

  const duplicateElement = useCallback(
    (id: string) => {
      if (!blueprint) return;
      if (blueprint.elements.length >= STUDIO_CAPS.maxElements) {
        setWarnings([`הגעת למקסימום של ${STUDIO_CAPS.maxElements} שכבות בתפאורה.`]);
        return;
      }
      const next = structuredClone(blueprint);
      const orig = next.elements.find((e) => e.id === id);
      if (!orig) return;
      const clone = structuredClone(orig);
      clone.id = `${orig.id}-copy-${Date.now().toString(36).slice(-3)}`;
      next.elements.push(clone);
      setSelectedLayerId(clone.id);
      void syncBlueprintTo3D(next, true);
    },
    [blueprint, syncBlueprintTo3D],
  );

  const reorderElement = useCallback(
    (id: string, delta: -1 | 1) => {
      if (!blueprint) return;
      const idx = blueprint.elements.findIndex((e) => e.id === id);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= blueprint.elements.length) return;
      const next = structuredClone(blueprint);
      const [moved] = next.elements.splice(idx, 1);
      next.elements.splice(target, 0, moved);
      void syncBlueprintTo3D(next, true);
    },
    [blueprint, syncBlueprintTo3D],
  );

  // Keyboard shortcuts: Cmd/Ctrl+Z (Undo), Cmd/Ctrl+Shift+Z or Ctrl+Y (Redo), Esc (Orbit/Close),
  // Delete/Backspace (Remove layer), H (Hide/Show layer), D (Duplicate layer)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditingText =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        setCtxMenu(null);
        setDropModalImg(null);
        setShareModal((s) => (s.open ? { open: false } : s));
        setBrushTool('orbit');
        return;
      }

      if (isEditingText || shareModal.open) return;

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (!isDesktop || !selectedLayerId) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeElement(selectedLayerId);
      } else if (!mod && key === 'h') {
        e.preventDefault();
        toggleElementHidden(selectedLayerId);
      } else if (!mod && key === 'd') {
        e.preventDefault();
        duplicateElement(selectedLayerId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shareModal.open, isDesktop, selectedLayerId, handleUndo, handleRedo, removeElement, toggleElementHidden, duplicateElement]);

  const setElementSpanU = useCallback(
    (id: string, nextSpan: [number, number], recordUndo = true) => {
      const curBp = blueprintRef.current;
      if (!curBp) return;
      const u0 = Math.max(0, Math.min(0.92, Math.round(nextSpan[0] * 100) / 100));
      const u1 = Math.max(u0 + 0.08, Math.min(1, Math.round(nextSpan[1] * 100) / 100));
      const next = structuredClone(curBp);
      const el = next.elements.find((e) => e.id === id);
      if (!el) return;
      if (el.proceduralBanner) {
        el.proceduralBanner.where = { spanU: [u0, u1] };
      } else if (el.proceduralSeats) {
        el.proceduralSeats.where = { spanU: [u0, u1] };
      } else if (el.placement) {
        el.placement = { ...el.placement, seats: undefined, fromEntrance: undefined, toEntrance: undefined, blocks: undefined, spanU: [u0, u1] };
      } else if (el.region) {
        el.region = { ...el.region, fromEntrance: undefined, toEntrance: undefined, blocks: undefined, spanU: [u0, u1] };
      }
      blueprintRef.current = next;
      void syncBlueprintTo3D(next, recordUndo);
    },
    [syncBlueprintTo3D],
  );

  // Sync 3D hover / context-menu highlight into Three.js scene
  useEffect(() => {
    controllerRef.current?.setHighlightedElement(ctxMenu?.elementId ?? hoveredElementId);
  }, [ctxMenu, hoveredElementId, ready]);

  // Close context menu on any outside click or Escape, and allow Delete key to remove hovered/selected layer
  useEffect(() => {
    const onWindowClick = () => setCtxMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCtxMenu(null);
        setHoveredElementId(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        const targetId = ctxMenu?.elementId ?? hoveredElementId ?? selectedLayerId;
        if (targetId) {
          e.preventDefault();
          removeElement(targetId);
        }
      }
    };
    window.addEventListener('click', onWindowClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', onWindowClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [ctxMenu, hoveredElementId, removeElement, selectedLayerId]);

  const describeElement = useCallback(
    (el: BlueprintElement): string => {
      const stand = el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand ?? activeStand;
      const kindHe = el.placement?.strobe ? 'פלאשים לבנים' : (KIND_LABELS_HE[el.kind] ?? el.kind);
      const detail =
        el.proceduralBanner?.artwork.source === 'text'
          ? ` "${el.proceduralBanner.artwork.text}"`
          : el.proceduralSeats?.mode === 'text'
            ? ` "${el.proceduralSeats.text}"`
            : '';
      return `${kindHe}${detail} · ${standLabels[stand]}`;
    },
    [activeStand, standLabels],
  );

  const updatePaletteColor = useCallback(
    (paletteIdx: number, color: string) => {
      if (!blueprint) return;
      const next = structuredClone(blueprint);
      if (!next.palette[paletteIdx]) return;
      next.palette[paletteIdx].color = color;
      void syncBlueprintTo3D(next, true);
    },
    [blueprint, syncBlueprintTo3D],
  );

  const handleDownloadSnapshot = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const dataUrl = ctrl.captureSnapshot('image/png', 1);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `tifo-${stadiumId}-${Date.now()}.png`;
    a.click();
  }, [stadiumId]);

  const handleOpenShare = useCallback(() => {
    const ctrl = controllerRef.current;
    const thumb = ctrl?.captureSnapshot('image/webp', 0.9);
    setShareModal({ open: true, thumb, copied: false });
  }, []);

  useEffect(() => {
    blueprintRef.current = blueprint;
  }, [blueprint]);

  useEffect(() => {
    controllerRef.current?.setOrbitEnabled(brushTool === 'orbit');
  }, [brushTool, ready]);

  const stampBrushAt = useCallback(
    (clientX: number, clientY: number, force = false) => {
      const ctrl = controllerRef.current;
      const curBp = blueprintRef.current;
      if (!ctrl || !curBp || brushTool === 'orbit') return;
      const now = performance.now();
      if (!force && now - lastPaintMsRef.current < 90) return;
      const hit = ctrl.pickSeatAt(clientX, clientY);
      if (!hit) return;

      const isStrobe = brushTool === 'strobe';
      const elId = isStrobe ? `brush-strobes-${hit.stand}` : `brush-flares-${hit.stand}`;
      const existing = curBp.elements.find((e) => e.id === elId);
      const prevSeats = existing?.placement?.seats ?? [];
      if (prevSeats.includes(hit.seatId)) return;
      if (prevSeats.length >= STUDIO_CAPS.maxFlaresPerElement) return;

      lastPaintMsRef.current = now;
      const next = structuredClone(curBp);
      if (!next.stands.includes(hit.stand)) next.stands.push(hit.stand);
      const nextSeats = [...prevSeats, hit.seatId];
      const nextEl = createPyroPreset({
        id: elId,
        preset: isStrobe ? 'strobes' : 'handFlares',
        stand: hit.stand,
        seats: nextSeats,
        colorId: isStrobe ? 'white' : 'primary',
      });
      nextEl.label = isStrobe ? 'פלאשים (מצויר ידנית)' : 'אבוקות (מצויר ידנית)';
      const idx = next.elements.findIndex((e) => e.id === elId);
      if (idx >= 0) next.elements[idx] = nextEl;
      else next.elements.push(nextEl);

      blueprintRef.current = next;
      void syncBlueprintTo3D(next, true);
    },
    [brushTool, syncBlueprintTo3D],
  );

  const hasFireworks = useMemo(
    () => Boolean(blueprint?.elements.some((e) => e.kind === 'fireworks' && !e.hidden)),
    [blueprint],
  );

  const hasPaintedPyro = useMemo(
    () => Boolean(blueprint?.elements.some((e) => e.id.startsWith('brush-'))),
    [blueprint],
  );

  const hasVerticalManuela = useMemo(
    () =>
      Boolean(
        blueprint?.elements.some(
          (e) =>
            !e.hidden &&
            e.proceduralBanner &&
            (e.proceduralBanner.mount === 'vertical' ||
              (e.kind === 'manuela' && (e.proceduralBanner.heightM ?? 0) >= 6)),
        ),
      ),
    [blueprint],
  );

  const activeImageManuela = useMemo(
    () =>
      blueprint?.elements.find(
        (e) =>
          !e.hidden &&
          e.proceduralBanner?.artwork.source === 'image' &&
          (e.proceduralBanner.mount === 'vertical' ||
            (e.kind === 'manuela' && (e.proceduralBanner.heightM ?? 0) >= 6)),
      ) ?? null,
    [blueprint],
  );

  const handleToggleManuelaStyle = useCallback(() => {
    if (!activeImageManuela || !blueprint) return;
    const next = structuredClone(blueprint);
    const el = next.elements.find((e) => e.id === activeImageManuela.id);
    if (el?.proceduralBanner?.artwork.source === 'image') {
      const cur = el.proceduralBanner.artwork.style ?? 'handPainted';
      el.proceduralBanner.artwork.style = cur === 'handPainted' ? 'printed' : 'handPainted';
      void syncBlueprintTo3D(next, true);
    }
  }, [activeImageManuela, blueprint, syncBlueprintTo3D]);

  const handleToggleManuelaCutout = useCallback(() => {
    if (!activeImageManuela || !blueprint) return;
    const next = structuredClone(blueprint);
    const el = next.elements.find((e) => e.id === activeImageManuela.id);
    if (el?.proceduralBanner?.artwork.source === 'image') {
      const cur = el.proceduralBanner.artwork.cutout ?? true;
      el.proceduralBanner.artwork.cutout = !cur;
      void syncBlueprintTo3D(next, true);
    }
  }, [activeImageManuela, blueprint, syncBlueprintTo3D]);

  const handleToggleFireworks = useCallback(() => {
    if (!blueprint) return;
    const next = structuredClone(blueprint);
    const existingIdx = next.elements.findIndex((e) => e.kind === 'fireworks');
    if (existingIdx >= 0) {
      next.elements.splice(existingIdx, 1);
    } else {
      if (!next.stands.includes(activeStand)) next.stands.push(activeStand);
      next.elements.push(
        createFireworksPreset({
          id: `fireworks-${activeStand}`,
          stand: activeStand,
          shellCount: 14,
          colorIds: ['primary', 'secondary'],
        }),
      );
    }
    void syncBlueprintTo3D(next, true);
  }, [activeStand, blueprint, syncBlueprintTo3D]);

  const handleClearPaintedPyro = useCallback(() => {
    if (!blueprint) return;
    const next: TifoBlueprint = {
      ...blueprint,
      elements: blueprint.elements.filter((e) => !e.id.startsWith('brush-')),
    };
    void syncBlueprintTo3D(next, true);
  }, [blueprint, syncBlueprintTo3D]);

  const visibleLayers = useMemo(() => {
    if (!blueprint) return [];
    if (layerStandFilter === 'all') return blueprint.elements;
    return blueprint.elements.filter((el) => {
      const s = el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand;
      return s === layerStandFilter;
    });
  }, [blueprint, layerStandFilter]);

  const handleCopyShareLink = useCallback(async () => {
    if (!blueprint) return;
    const { hash, strippedBlobCount } = await encodeBlueprintForHash(blueprint);
    const url = new URL(location.href);
    url.searchParams.set('stadium', blueprint.stadium);
    if (blueprint.tenant) url.searchParams.set('tenant', blueprint.tenant);
    else url.searchParams.delete('tenant');
    url.searchParams.delete('preset');
    url.hash = hash.slice(1);
    try {
      await navigator.clipboard.writeText(url.href);
    } catch {
      window.history.replaceState(window.history.state, '', url.href);
    }
    setShareModal((s) => ({
      ...s,
      linkCopied: true,
      linkWarning:
        strippedBlobCount > 0
          ? `שים לב: ${strippedBlobCount} תמונות מקומיות הומרו לכיתוב בקישור השיתוף.`
          : undefined,
    }));
  }, [blueprint]);

  const handleImportBlueprint = useCallback(() => {
    const res = parseBlueprintJson(shareModal.importText ?? '');
    if (!res.ok) {
      setShareModal((s) => ({ ...s, importError: res.error }));
      return;
    }
    const imported = res.blueprint;
    setShareModal({ open: false });
    if (imported.stadium !== stadiumId || (imported.tenant ?? undefined) !== tenantId) {
      sharedBlueprintRef.current = imported;
      const url = new URL(location.href);
      url.searchParams.set('stadium', imported.stadium);
      if (imported.tenant) url.searchParams.set('tenant', imported.tenant);
      else url.searchParams.delete('tenant');
      url.searchParams.delete('preset');
      window.history.replaceState(window.history.state, '', url.href);
      setStadiumId(imported.stadium);
      setTenantId(imported.tenant ?? undefined);
      return;
    }
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    void syncBlueprintTo3D({ ...imported, stadiumGeometryVersion: ctrl.geometryVersion }, true);
    setSelectedLayerId(imported.elements[0]?.id ?? null);
  }, [shareModal.importText, stadiumId, tenantId, syncBlueprintTo3D]);

  return (
    <div className={`st-shell ${!isDesktop ? 'is-mobile' : ''}`} dir="rtl" style={shellThemeStyle}>
      {/* Top Bar */}
      <header className="st-header" inert={shareModal.open}>
        <div className="st-header-group">
          <a className="st-back" href={withBase('/')}>
            → המוזיאון
          </a>
          <span className="st-sep" />
          <div className="st-brand">
            <span className="st-dot" />
            <strong>TIFO STUDIO</strong>
          </div>
          <select
            aria-label="בחר אצטדיון"
            className="st-select"
            value={`${stadiumId}::${tenantId ?? ''}`}
            onChange={(e) => {
              const [s, t] = e.target.value.split('::');
              handleSwitchStadium(s, t || undefined);
            }}
          >
            {STADIUM_OPTIONS.map((opt) => (
              <option key={`${opt.stadium}-${opt.tenant ?? ''}`} value={`${opt.stadium}::${opt.tenant ?? ''}`}>
                {opt.labelHe}
              </option>
            ))}
          </select>

          <select
            aria-label="תבנית פתיחה"
            className="st-select st-preset-select"
            value=""
            onChange={(e) => {
              if (e.target.value) handleApplyPreset(e.target.value);
            }}
            disabled={!ready}
          >
            <option value="">תבנית מהירה…</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nameHe}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="st-btn st-btn-ghost"
            onClick={handleStartClean}
            disabled={!ready || !blueprint?.elements.length}
            title="מחק את כל השכבות והתחל מדף חלק (ניתן לביטול עם ⌘Z)"
          >
            התחל נקי
          </button>

          {blueprint && (
            <input
              className="st-title-input"
              aria-label="שם התפאורה"
              value={blueprint.title.he}
              onChange={(e) => setBlueprint({ ...blueprint, title: { ...blueprint.title, he: e.target.value } })}
              onBlur={() => blueprint && void saveDraft(stadiumId, tenantId, blueprint)}
              placeholder="שם התפאורה…"
            />
          )}
        </div>

        <div className="st-header-group">
          {saveStamp && <span className="st-saved">נשמר {saveStamp}</span>}
          <button type="button" className="st-icon-btn" onClick={handleUndo} disabled={!undoStack.length} title="בטל (⌘Z)">
            ↶
          </button>
          <button type="button" className="st-icon-btn" onClick={handleRedo} disabled={!redoStack.length} title="בצע שוב (⌘⇧Z)">
            ↷
          </button>
          <button type="button" className="st-btn st-btn-ghost" onClick={handleDownloadSnapshot} disabled={!ready}>
            צלם תמונה
          </button>
          <button type="button" className="st-btn st-btn-primary" onClick={handleOpenShare} disabled={!ready}>
            שמור ושתף
          </button>
        </div>
      </header>

      {/* Main Split-Pane */}
      <div className="st-main" inert={shareModal.open}>
        {/* Right Panel: Interactive 4-Stand Map + AI Director / Layers */}
        <aside className="st-panel">
          {/* Interactive Real-Proportion Football Pitch & Gate Map */}
          <div className="st-bowl-box">
            <div className="st-bowl-header">
              <span>בחירת יציע / שער לעריכה</span>
              <small>
                {activeStandsCount} מתוך {availableStands.length} יציעים פעילים
              </small>
            </div>
            <div className="st-pitch-map" dir="ltr">
              {/* North (Behind-Goal — shorter 68 m width) */}
              <button
                type="button"
                className={`st-stand-btn st-pm-north ${activeStand === 'north' && cameraFocus !== 'aerial' ? 'active' : ''} ${standCounts.north > 0 ? 'has-tifo' : ''}`}
                disabled={!availableStands.includes('north')}
                onClick={() => {
                  handleFocus('north');
                  if (activeTab === 'layers') setLayerStandFilter('north');
                }}
              >
                <span>{standLabels.north}</span>
                {standCounts.north > 0 && <em>{standCounts.north}</em>}
              </button>

              {/* West Touchline (Long 105 m — distinct Gates 2, 1/VIP, 13 on Bloomfield) */}
              <div className="st-pm-west">
                {stadiumId === 'bloomfield' ? (
                  <>
                    <button
                      type="button"
                      className={`st-stand-btn st-gate-seg ${activeStand === 'west' && cameraFocus !== 'aerial' && (!activeGate || activeGate === '2') ? 'active' : ''} ${standCounts.west > 0 ? 'has-tifo' : ''}`}
                      onClick={() => {
                        handleFocus('west', '2');
                        if (activeTab === 'layers') setLayerStandFilter('west');
                      }}
                    >
                      <span>שער 2</span>
                    </button>
                    <button
                      type="button"
                      className={`st-stand-btn st-gate-seg st-gate-mid ${activeStand === 'west' && cameraFocus !== 'aerial' && activeGate === '1' ? 'active' : ''} ${standCounts.west > 0 ? 'has-tifo' : ''}`}
                      onClick={() => {
                        handleFocus('west', '1');
                        if (activeTab === 'layers') setLayerStandFilter('west');
                      }}
                    >
                      <span>1·VIP</span>
                    </button>
                    <button
                      type="button"
                      className={`st-stand-btn st-gate-seg ${activeStand === 'west' && cameraFocus !== 'aerial' && (!activeGate || activeGate === '13') ? 'active' : ''} ${standCounts.west > 0 ? 'has-tifo' : ''}`}
                      onClick={() => {
                        handleFocus('west', '13');
                        if (activeTab === 'layers') setLayerStandFilter('west');
                      }}
                    >
                      <span>שער 13</span>
                      {standCounts.west > 0 && <em>{standCounts.west}</em>}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className={`st-stand-btn st-gate-full ${activeStand === 'west' && cameraFocus !== 'aerial' ? 'active' : ''} ${standCounts.west > 0 ? 'has-tifo' : ''}`}
                    disabled={!availableStands.includes('west')}
                    onClick={() => {
                      handleFocus('west');
                      if (activeTab === 'layers') setLayerStandFilter('west');
                    }}
                  >
                    <span>{standLabels.west}</span>
                    {standCounts.west > 0 && <em>{standCounts.west}</em>}
                  </button>
                )}
              </div>

              {/* Real Proportional 68m × 105m Football Pitch SVG (center circle = 360° aerial) */}
              <button
                type="button"
                className={`st-pm-pitch ${cameraFocus === 'aerial' ? 'active' : ''}`}
                title="מבט אווירי 360°"
                onClick={() => {
                  handleFocus('aerial');
                  if (activeTab === 'layers') setLayerStandFilter('all');
                }}
              >
                <svg viewBox="0 0 136 210" className="st-pitch-svg" aria-hidden="true">
                  {/* Alternating mowed turf stripes */}
                  <rect x="0" y="0" width="136" height="210" rx="4" fill="#1d5f31" />
                  <rect x="0" y="21" width="136" height="21" fill="#226b38" />
                  <rect x="0" y="63" width="136" height="21" fill="#226b38" />
                  <rect x="0" y="105" width="136" height="21" fill="#226b38" />
                  <rect x="0" y="147" width="136" height="21" fill="#226b38" />
                  <rect x="0" y="189" width="136" height="21" fill="#226b38" />
                  {/* Pitch perimeter (68m × 105m scaled 2x inside 10px margin) */}
                  <g fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4">
                    <rect x="8" y="8" width="120" height="194" />
                    {/* Halfway line + center circle */}
                    <line x1="8" y1="105" x2="128" y2="105" />
                    <circle cx="68" cy="105" r="18" />
                    {/* North goal + penalty area + 6-yard box + penalty arc */}
                    <rect x="57" y="3.5" width="22" height="4.5" strokeOpacity="0.9" />
                    <rect x="33" y="8" width="70" height="30" />
                    <rect x="51" y="8" width="34" height="11" />
                    <path d="M 54 38 A 18 18 0 0 0 82 38" />
                    {/* South goal + penalty area + 6-yard box + penalty arc */}
                    <rect x="57" y="202" width="22" height="4.5" strokeOpacity="0.9" />
                    <rect x="33" y="172" width="70" height="30" />
                    <rect x="51" y="191" width="34" height="11" />
                    <path d="M 54 172 A 18 18 0 0 1 82 172" />
                  </g>
                  <circle cx="68" cy="28" r="1.4" fill="rgba(255,255,255,0.8)" />
                  <circle cx="68" cy="182" r="1.4" fill="rgba(255,255,255,0.8)" />
                </svg>
                <span className="st-pitch-360">360°</span>
              </button>

              {/* East Touchline (Long 105 m — distinct Gate 7 north & Gate 8 south on Bloomfield) */}
              <div className="st-pm-east">
                {stadiumId === 'bloomfield' ? (
                  <>
                    <button
                      type="button"
                      className={`st-stand-btn st-gate-seg ${activeStand === 'east' && cameraFocus !== 'aerial' && (!activeGate || activeGate === '7') ? 'active' : ''} ${standCounts.east > 0 ? 'has-tifo' : ''}`}
                      onClick={() => {
                        handleFocus('east', '7');
                        if (activeTab === 'layers') setLayerStandFilter('east');
                      }}
                    >
                      <span>שער 7</span>
                      {standCounts.east > 0 && <em>{standCounts.east}</em>}
                    </button>
                    <button
                      type="button"
                      className={`st-stand-btn st-gate-seg ${activeStand === 'east' && cameraFocus !== 'aerial' && (!activeGate || activeGate === '8') ? 'active' : ''} ${standCounts.east > 0 ? 'has-tifo' : ''}`}
                      onClick={() => {
                        handleFocus('east', '8');
                        if (activeTab === 'layers') setLayerStandFilter('east');
                      }}
                    >
                      <span>שער 8</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className={`st-stand-btn st-gate-full ${activeStand === 'east' && cameraFocus !== 'aerial' ? 'active' : ''} ${standCounts.east > 0 ? 'has-tifo' : ''}`}
                    disabled={!availableStands.includes('east')}
                    onClick={() => {
                      handleFocus('east');
                      if (activeTab === 'layers') setLayerStandFilter('east');
                    }}
                  >
                    <span>{standLabels.east}</span>
                    {standCounts.east > 0 && <em>{standCounts.east}</em>}
                  </button>
                )}
              </div>

              {/* South (Behind-Goal — shorter 68 m width) */}
              <button
                type="button"
                className={`st-stand-btn st-pm-south ${activeStand === 'south' && cameraFocus !== 'aerial' ? 'active' : ''} ${standCounts.south > 0 ? 'has-tifo' : ''}`}
                disabled={!availableStands.includes('south')}
                onClick={() => {
                  handleFocus('south');
                  if (activeTab === 'layers') setLayerStandFilter('south');
                }}
              >
                <span>{standLabels.south}</span>
                {standCounts.south > 0 && <em>{standCounts.south}</em>}
              </button>
            </div>
            {standHasTwoTiers && (
              <div className="st-tier-bar" role="group" aria-label="בחירת מפלס ביציע">
                <span className="st-tier-label">{standLabels[activeStand]}:</span>
                <button
                  type="button"
                  className={activeTier === 'all' ? 'on' : ''}
                  onClick={() => setActiveTier('all')}
                >
                  כל היציע
                </button>
                <button
                  type="button"
                  className={activeTier === 'lower-tier' ? 'on' : ''}
                  onClick={() => setActiveTier('lower-tier')}
                >
                  תחתון
                </button>
                <button
                  type="button"
                  className={activeTier === 'upper-tier' ? 'on' : ''}
                  onClick={() => setActiveTier('upper-tier')}
                >
                  עליון
                </button>
              </div>
            )}
          </div>

          {/* 2 Clean Tabs: AI Director vs Layers */}
          <div className="st-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ai'}
              className={`st-tab ${activeTab === 'ai' ? 'on' : ''}`}
              onClick={() => setActiveTab('ai')}
            >
              במאי AI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'layers'}
              className={`st-tab ${activeTab === 'layers' ? 'on' : ''}`}
              onClick={() => setActiveTab('layers')}
            >
              שכבות ({blueprint?.elements.length ?? 0})
            </button>
          </div>

          {/* TAB 1: REAL OPENAI AI DIRECTOR */}
          {activeTab === 'ai' && (
            <div className="st-ai-pane">
              {needsApiKey && isLocalDev && (
                <div className="st-key-card">
                  <strong>חבר OpenAI API להפעלת במאי ה־AI</strong>
                  <p>המפתח נשמר ב־sessionStorage של הלשונית בלבד (או הגדר <code>OPENAI_API_KEY</code> ב־<code>.env.local</code>).</p>
                  <div className="st-key-row">
                    <input
                      type="password"
                      dir="ltr"
                      placeholder="sk-..."
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                    />
                    <button type="button" className="st-btn st-btn-primary" onClick={handleSaveDevKey}>
                      חבר
                    </button>
                  </div>
                </div>
              )}

              <div className="st-chat-scroll">
                {messages.map((m) => (
                  <div key={m.id} className={`st-bubble st-bubble-${m.role} ${m.isError ? 'err' : ''}`}>
                    {m.imagePreview && (
                      <div className="st-bubble-img">
                        <img src={m.imagePreview.blobUrl} alt={m.imagePreview.name} />
                        <span>{m.imagePreview.name}</span>
                      </div>
                    )}
                    <p>{m.text}</p>
                    {m.badges && m.badges.length > 0 && (
                      <div className="st-badges">
                        {m.badges.map((b) => (
                          <span key={b} className="st-action-badge">
                            ✓ {b}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {busy && (
                  <div className="st-bubble st-bubble-assistant st-thinking">
                    <span>מכין את התפאורה…</span>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              {messages.length <= 1 && !inputText.trim() && !pendingImage && (
                <div className="st-examples">
                  {examplePrompts.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      className="st-example-btn"
                      disabled={!ready || busy}
                      onClick={() => void handleSendPrompt(ex)}
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              )}

              {pendingImage && (
                <div className="st-pending-img">
                  <img src={pendingImage.blobUrl} alt={pendingImage.name} />
                  <span>{pendingImage.name}</span>
                  <button type="button" onClick={() => setPendingImage(null)} aria-label="הסר תמונה">
                    ✕
                  </button>
                </div>
              )}

              <form
                className="st-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendPrompt();
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileChosen(f, false);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="st-attach"
                  title="צרף לוגו או תמונה (או הדבק ישירות עם Ctrl+V)"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={!ready}
                >
                  📎
                </button>
                <input
                  type="text"
                  className="st-input"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="תאר תפאורה, או הדבק תמונה עם Ctrl+V…"
                  disabled={!ready || busy}
                />
                <button type="submit" className="st-send" disabled={!ready || busy || (!inputText.trim() && !pendingImage)}>
                  שלח
                </button>
              </form>
            </div>
          )}

          {/* TAB 2: MULTI-STAND VISUAL LAYER EDITOR */}
          {activeTab === 'layers' && blueprint && (
            <div className="st-layers-scroll">
              {/* Club Palette */}
              <div className="st-block">
                <div className="st-block-title">פלטת צבעים</div>
                <div className="st-palette">
                  {blueprint.palette
                    .map((p, idx) => ({ p, idx }))
                    .filter(({ p }) => !p.id.startsWith('mosaic_') && !p.id.startsWith('pyro_'))
                    .map(({ p, idx }) => (
                      <label key={p.id} className="st-swatch">
                        <input type="color" value={p.color} onChange={(e) => updatePaletteColor(idx, e.target.value)} />
                        <span>{idx === 0 ? 'ראשי' : idx === 1 ? 'משני' : 'שלישי'}</span>
                      </label>
                    ))}
                </div>
              </div>

              {/* Add Element on Active Stand (and Active Tier if two-tier) or All 4 Stands */}
              <div className="st-block">
                <div className="st-block-title">
                  <span>
                    הוסף ל{standLabels[activeStand]}
                    {activeTier === 'upper-tier' ? ' · עליון' : activeTier === 'lower-tier' ? ' · תחתון' : ''}
                  </span>
                  <button
                    type="button"
                    className="st-link-btn"
                    onClick={() => handleAddElement('cards', true)}
                  >
                    פלקטים לכל 4 היציעים
                  </button>
                </div>
                <div className="st-add-grid">
                  <button type="button" onClick={() => handleAddElement('manuela')}>+ מנואלה (הרמה)</button>
                  <button type="button" onClick={() => handleAddElement('dropBanner')}>+ דגל פריסה</button>
                  <button type="button" onClick={() => handleAddElement('frontBanner')}>+ שלט חזית</button>
                  <button type="button" onClick={() => handleAddElement('cards')}>+ פלקטים</button>
                  <button type="button" onClick={() => handleAddElement('handFlags')}>+ דגלונים</button>
                  <button type="button" onClick={() => handleAddElement('pyro')}>🔥 אבוקות ימיות</button>
                  <button type="button" onClick={() => handleAddElement('strobes')}>⚡ פלאשים לבנים</button>
                  <button type="button" onClick={() => handleAddElement('smoke')}>💨 רימוני עשן</button>
                  <button type="button" onClick={() => handleAddElement('fireworks')}>🎆 זיקוקים</button>
                  <button type="button" onClick={() => handleAddElement('streamers')}>+ סרטים</button>
                  <label className="st-upload-btn">
                    + תמונה / לוגו
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleFileChosen(f, true);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              {/* Filter by stand */}
              <div className="st-filter-row">
                <button
                  type="button"
                  className={layerStandFilter === 'all' ? 'on' : ''}
                  onClick={() => setLayerStandFilter('all')}
                >
                  הכל ({blueprint.elements.length})
                </button>
                {availableStands.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={layerStandFilter === s ? 'on' : ''}
                    onClick={() => {
                      setLayerStandFilter(s);
                      handleFocus(s);
                    }}
                  >
                    {standLabels[s]} ({standCounts[s]})
                  </button>
                ))}
              </div>

              {/* Layers List */}
              <div className="st-layers-list">
                {visibleLayers.length === 0 && (
                  <p className="st-empty">אין שכבות ביציע זה. בחר אלמנט למעלה או תאר לבמאי ה־AI.</p>
                )}
                {visibleLayers.map((el) => {
                  const open = selectedLayerId === el.id;
                  const hovered = hoveredElementId === el.id || ctxMenu?.elementId === el.id;
                  const stand = el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand ?? activeStand;
                  return (
                    <div
                      key={el.id}
                      className={`st-layer ${open ? 'open' : ''} ${hovered ? 'is-hovered' : ''} ${el.hidden ? 'is-hidden' : ''}`}
                      onMouseEnter={() => setHoveredElementId(el.id)}
                      onMouseLeave={() => setHoveredElementId((cur) => (cur === el.id ? null : cur))}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setHoveredElementId(el.id);
                        setCtxMenu({ x: e.clientX, y: e.clientY, elementId: el.id });
                      }}
                    >
                      <div
                        className="st-layer-head"
                        onClick={() => {
                          setSelectedLayerId(open ? null : el.id);
                          handleFocus(stand);
                        }}
                      >
                        <div>
                          <strong>{el.placement?.strobe ? 'פלאשים לבנים' : (KIND_LABELS_HE[el.kind] ?? el.kind)}</strong>
                          <small>
                            {standLabels[stand]} ·{' '}
                            {el.proceduralBanner?.artwork.source === 'text'
                              ? `"${el.proceduralBanner.artwork.text}"`
                              : el.proceduralBanner?.artwork.source === 'image'
                                ? 'תמונה מותאמת'
                                : el.proceduralSeats?.mode === 'text'
                                  ? `"${el.proceduralSeats.text}"`
                                  : el.proceduralSeats
                                    ? el.proceduralSeats.mode
                                    : el.placement?.seats?.length
                                      ? `${el.placement.seats.length} נקודות`
                                      : el.placement?.count
                                        ? `${el.placement.count} יח׳`
                                        : ''}
                          </small>
                        </div>
                        <div className="st-layer-actions">
                          <button
                            type="button"
                            className="st-eye"
                            title="העלה שכבה"
                            onClick={(e) => {
                              e.stopPropagation();
                              reorderElement(el.id, -1);
                            }}
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            className="st-eye"
                            title="הורד שכבה"
                            onClick={(e) => {
                              e.stopPropagation();
                              reorderElement(el.id, 1);
                            }}
                          >
                            ▼
                          </button>
                          <button
                            type="button"
                            className="st-eye"
                            title={el.hidden ? 'הצג שכבה' : 'הסתר שכבה'}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleElementHidden(el.id);
                            }}
                          >
                            {el.hidden ? '🙈' : '👁️'}
                          </button>
                          <button
                            type="button"
                            className="st-del"
                            title="מחק"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeElement(el.id);
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      {open && (
                        <div className="st-layer-body">
                          <div className="st-row-2">
                            <label className="st-field">
                              יציע
                              <select
                                value={stand}
                                onChange={(e) => {
                                  const nextStand = e.target.value as StandSide;
                                  updateElement(el.id, (cur, ctrl) => {
                                    const span = ctrl.resolveSpan(nextStand, 'all');
                                    const copy = structuredClone(cur);
                                    copy.stand = nextStand;
                                    if (copy.proceduralBanner) {
                                      copy.proceduralBanner.stand = nextStand;
                                      copy.proceduralBanner.where = span.where;
                                    }
                                    if (copy.proceduralSeats) {
                                      copy.proceduralSeats.stand = nextStand;
                                      copy.proceduralSeats.where = span.where;
                                    }
                                    if (copy.placement) copy.placement = { ...copy.placement, seats: undefined, spanU: undefined, ...span.where };
                                    if (copy.region) copy.region = { ...copy.region, ...span.where };
                                    return copy;
                                  });
                                  handleFocus(nextStand);
                                }}
                              >
                                {availableStands.map((s) => (
                                  <option key={s} value={s}>{standLabels[s]}</option>
                                ))}
                              </select>
                            </label>

                            <label className="st-field">
                              פריסה ביציע
                              <select
                                defaultValue="all"
                                onChange={(e) => {
                                  const reg = e.target.value as SpanRegionQuery;
                                  updateElement(el.id, (cur, ctrl) => {
                                    const st = cur.stand ?? activeStand;
                                    const span = ctrl.resolveSpan(st, reg);
                                    const copy = structuredClone(cur);
                                    if (copy.proceduralBanner) copy.proceduralBanner.where = span.where;
                                    if (copy.proceduralSeats) copy.proceduralSeats.where = span.where;
                                    if (copy.placement) copy.placement = { ...copy.placement, seats: undefined, spanU: undefined, ...span.where };
                                    if (copy.region) copy.region = { ...copy.region, ...span.where };
                                    return copy;
                                  });
                                }}
                              >
                                {(Object.keys(REGION_LABELS_HE) as SpanRegionQuery[]).map((r) => (
                                  <option key={r} value={r}>{REGION_LABELS_HE[r]}</option>
                                ))}
                              </select>
                            </label>
                          </div>

                          {/* Photoshop-grade continuous horizontal Transform (X% & Width%) */}
                          {el.kind !== 'fireworks' && (() => {
                            const curSpan =
                              el.proceduralBanner?.where?.spanU ??
                              el.proceduralSeats?.where?.spanU ??
                              el.placement?.spanU ??
                              el.region?.spanU ??
                              ([0, 1] as [number, number]);
                            const xPct = Math.round(curSpan[0] * 100);
                            const wPct = Math.max(10, Math.round((curSpan[1] - curSpan[0]) * 100));
                            return (
                              <div className="st-row-2">
                                <label className="st-field">
                                  מיקום אופקי: {xPct}%
                                  <input
                                    type="range"
                                    min={0}
                                    max={Math.max(0, 100 - wPct)}
                                    value={xPct}
                                    onChange={(e) => {
                                      const nx = Number(e.target.value) / 100;
                                      setElementSpanU(el.id, [nx, Math.min(1, nx + wPct / 100)], true);
                                    }}
                                  />
                                </label>
                                <label className="st-field">
                                  רוחב ביציע: {wPct}%
                                  <input
                                    type="range"
                                    min={12}
                                    max={100}
                                    value={wPct}
                                    onChange={(e) => {
                                      const nw = Number(e.target.value) / 100;
                                      const nx = Math.min(curSpan[0], 1 - nw);
                                      setElementSpanU(el.id, [nx, nx + nw], true);
                                    }}
                                  />
                                </label>
                              </div>
                            );
                          })()}

                          {el.proceduralBanner && (
                            <>
                              {el.proceduralBanner.artwork.source === 'text' && (
                                <>
                                  <div className="st-row-2">
                                    <label className="st-field">
                                      כיתוב ראשי
                                      <input
                                        type="text"
                                        value={el.proceduralBanner.artwork.text}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') cur.proceduralBanner.artwork.text = val;
                                            return cur;
                                          });
                                        }}
                                      />
                                    </label>
                                    <label className="st-field">
                                      כותרת משנה
                                      <input
                                        type="text"
                                        placeholder="אופציונלי…"
                                        value={el.proceduralBanner.artwork.subtitle ?? ''}
                                        onChange={(e) => {
                                          const val = e.target.value || undefined;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') cur.proceduralBanner.artwork.subtitle = val;
                                            return cur;
                                          });
                                        }}
                                      />
                                    </label>
                                  </div>
                                  <div className="st-row-2">
                                    <label className="st-field">
                                      סגנון רקע
                                      <select
                                        value={el.proceduralBanner.artwork.backgroundStyle ?? 'solid'}
                                        onChange={(e) => {
                                          const style = e.target.value as 'solid' | 'gradient' | 'stripes';
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') {
                                              cur.proceduralBanner.artwork.backgroundStyle = style;
                                              cur.proceduralBanner.artwork.secondaryColor ??= '#141414';
                                            }
                                            return cur;
                                          });
                                        }}
                                      >
                                        <option value="solid">צבע אחיד</option>
                                        <option value="gradient">גרדיאנט</option>
                                        <option value="stripes">פסים</option>
                                      </select>
                                    </label>
                                    <label className="st-field">
                                      גודל טקסט: {Math.round((el.proceduralBanner.artwork.fontScale ?? 1) * 100)}%
                                      <input
                                        type="range"
                                        min={50}
                                        max={145}
                                        value={Math.round((el.proceduralBanner.artwork.fontScale ?? 1) * 100)}
                                        onChange={(e) => {
                                          const sc = Number(e.target.value) / 100;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') cur.proceduralBanner.artwork.fontScale = sc;
                                            return cur;
                                          });
                                        }}
                                      />
                                    </label>
                                  </div>
                                  <div className="st-row-2">
                                    <label className="st-field">
                                      צבע רקע
                                      <input
                                        type="color"
                                        value={el.proceduralBanner.artwork.backgroundColor}
                                        onChange={(e) => {
                                          const c = e.target.value;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') cur.proceduralBanner.artwork.backgroundColor = c;
                                            return cur;
                                          });
                                        }}
                                      />
                                    </label>
                                    <label className="st-field">
                                      צבע טקסט
                                      <input
                                        type="color"
                                        value={el.proceduralBanner.artwork.textColor}
                                        onChange={(e) => {
                                          const c = e.target.value;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') {
                                              cur.proceduralBanner.artwork.textColor = c;
                                              cur.proceduralBanner.artwork.borderColor = c;
                                            }
                                            return cur;
                                          });
                                        }}
                                      />
                                    </label>
                                  </div>
                                  <div className="st-row-2">
                                    <label className="st-field">
                                      סמל בצד שמאל
                                      <select
                                        value={el.proceduralBanner.artwork.crestLeft ?? ''}
                                        onChange={(e) => {
                                          const val = (e.target.value || undefined) as ClubCrestId | undefined;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') {
                                              cur.proceduralBanner.artwork.crestLeft = val;
                                            }
                                            return cur;
                                          });
                                        }}
                                      >
                                        <option value="">ללא סמל</option>
                                        {CLUB_CREST_OPTIONS.map((c) => (
                                          <option key={c.id} value={c.id}>
                                            {c.labelHe}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                    <label className="st-field">
                                      סמל בצד ימין
                                      <select
                                        value={el.proceduralBanner.artwork.crestRight ?? ''}
                                        onChange={(e) => {
                                          const val = (e.target.value || undefined) as ClubCrestId | undefined;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'text') {
                                              cur.proceduralBanner.artwork.crestRight = val;
                                            }
                                            return cur;
                                          });
                                        }}
                                      >
                                        <option value="">ללא סמל</option>
                                        {CLUB_CREST_OPTIONS.map((c) => (
                                          <option key={c.id} value={c.id}>
                                            {c.labelHe}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  </div>
                                </>
                              )}
                              {el.kind === 'dropBanner' && (
                                <div className="st-row-2">
                                  <label className="st-field">
                                    שורה התחלה: {el.proceduralBanner.rows?.[0] ?? 3}
                                    <input
                                      type="range"
                                      min={1}
                                      max={Math.max(1, (el.proceduralBanner.rows?.[1] ?? 22) - 4)}
                                      value={el.proceduralBanner.rows?.[0] ?? 3}
                                      onChange={(e) => {
                                        const lo = Number(e.target.value);
                                        updateElement(el.id, (cur) => {
                                          if (cur.proceduralBanner) {
                                            const hi = Math.max(lo + 4, cur.proceduralBanner.rows?.[1] ?? 22);
                                            cur.proceduralBanner.rows = [lo, hi];
                                          }
                                          return cur;
                                        });
                                      }}
                                    />
                                  </label>
                                  <label className="st-field">
                                    שורה סוף: {el.proceduralBanner.rows?.[1] ?? 22}
                                    <input
                                      type="range"
                                      min={(el.proceduralBanner.rows?.[0] ?? 3) + 4}
                                      max={36}
                                      value={el.proceduralBanner.rows?.[1] ?? 22}
                                      onChange={(e) => {
                                        const hi = Number(e.target.value);
                                        updateElement(el.id, (cur) => {
                                          if (cur.proceduralBanner) {
                                            const lo = Math.min(hi - 4, cur.proceduralBanner.rows?.[0] ?? 3);
                                            cur.proceduralBanner.rows = [lo, hi];
                                          }
                                          return cur;
                                        });
                                      }}
                                    />
                                  </label>
                                </div>
                              )}
                              <label className="st-field">
                                סוג תלייה
                                <select
                                  value={
                                    el.proceduralBanner.mount ??
                                    (el.kind === 'dropBanner'
                                      ? 'rake'
                                      : el.kind === 'manuela' && (el.proceduralBanner.heightM ?? 0) >= 6
                                        ? 'vertical'
                                        : 'rail')
                                  }
                                  onChange={(e) => {
                                    const mount = e.target.value as 'vertical' | 'rake' | 'rail';
                                    updateElement(el.id, (cur) => {
                                      if (!cur.proceduralBanner) return cur;
                                      cur.proceduralBanner.mount = mount;
                                      if (mount === 'vertical') {
                                        cur.kind = 'manuela';
                                        cur.proceduralBanner.heightM = Math.max(12, cur.proceduralBanner.heightM ?? 18);
                                      } else if (mount === 'rake') {
                                        cur.kind = 'dropBanner';
                                        cur.proceduralBanner.rows ??= [4, 24];
                                      } else {
                                        cur.kind = 'frontBanner';
                                        cur.proceduralBanner.heightM = Math.min(4.5, cur.proceduralBanner.heightM ?? 1.9);
                                      }
                                      return cur;
                                    });
                                  }}
                                >
                                  <option value="vertical">מנואלה אנכית (הרמה על חבלים)</option>
                                  <option value="rake">דגל פריסה (פרוס על הקהל)</option>
                                  <option value="rail">שלט חזית (מעקה קדמי)</option>
                                </select>
                              </label>
                              {(el.proceduralBanner.mount === 'vertical' ||
                                (el.kind === 'manuela' && (el.proceduralBanner.heightM ?? 0) >= 6)) ? (
                                <>
                                  <label className="st-field">
                                    גובה מנואלה: {(el.proceduralBanner.heightM ?? 18.0).toFixed(1)} מ׳
                                    <input
                                      type="range"
                                      min={80}
                                      max={260}
                                      value={Math.round((el.proceduralBanner.heightM ?? 18.0) * 10)}
                                      onChange={(e) => {
                                        const h = Number(e.target.value) / 10;
                                        updateElement(el.id, (cur) => {
                                          if (cur.proceduralBanner) cur.proceduralBanner.heightM = h;
                                          return cur;
                                        });
                                      }}
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    className="st-btn-ghost"
                                    style={{ width: '100%', justifyContent: 'center' }}
                                    onClick={() => controllerRef.current?.replayHoist()}
                                  >
                                    ⬆️ הרם מנואלה מחדש (אנימציית הרמה)
                                  </button>
                                </>
                              ) : (el.kind === 'frontBanner' || el.kind === 'manuela') && (
                                <label className="st-field">
                                  גובה שלט: {(el.proceduralBanner.heightM ?? 1.9).toFixed(1)} מ׳
                                  <input
                                    type="range"
                                    min={12}
                                    max={55}
                                    value={Math.round((el.proceduralBanner.heightM ?? 1.9) * 10)}
                                    onChange={(e) => {
                                      const h = Number(e.target.value) / 10;
                                      updateElement(el.id, (cur) => {
                                        if (cur.proceduralBanner) cur.proceduralBanner.heightM = h;
                                        return cur;
                                      });
                                    }}
                                  />
                                </label>
                              )}
                              {el.proceduralBanner.artwork.source === 'image' && (() => {
                                const isVert =
                                  el.proceduralBanner.mount === 'vertical' ||
                                  (el.kind === 'manuela' && (el.proceduralBanner.heightM ?? 0) >= 6);
                                const curStyle = el.proceduralBanner.artwork.style ?? (isVert ? 'handPainted' : 'printed');
                                const curCutout = el.proceduralBanner.artwork.cutout ?? isVert;
                                return (
                                  <>
                                    <label className="st-field">
                                      סגנון מנואלה / תמונה
                                      <select
                                        value={curStyle}
                                        onChange={(e) => {
                                          const style = e.target.value as 'handPainted' | 'printed';
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'image') {
                                              cur.proceduralBanner.artwork.style = style;
                                            }
                                            return cur;
                                          });
                                        }}
                                      >
                                        <option value="handPainted">🎨 צבוע ביד (מנואלה אמיתית)</option>
                                        <option value="printed">🖨️ הדפסה מלאה (מקורית)</option>
                                      </select>
                                    </label>
                                    <label
                                      className="st-field"
                                      style={{ flexDirection: 'row', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={curCutout}
                                        onChange={(e) => {
                                          const checked = e.target.checked;
                                          updateElement(el.id, (cur) => {
                                            if (cur.proceduralBanner?.artwork.source === 'image') {
                                              cur.proceduralBanner.artwork.cutout = checked;
                                              cur.proceduralBanner.artwork.fit = checked || isVert ? 'contain' : 'cover';
                                            }
                                            return cur;
                                          });
                                        }}
                                      />
                                      <span>✂️ חתוך רקע אוטומטית (Cut-out)</span>
                                    </label>
                                  </>
                                );
                              })()}
                              <label className="st-upload-dashed">
                                החלף בתמונה מותאמת
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp"
                                  hidden
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (!f) return;
                                    void prepareLocalImage(f).then((img) => {
                                      lastImageRef.current = img;
                                      updateElement(el.id, (cur) => {
                                        if (cur.proceduralBanner) {
                                          const isVert =
                                            cur.proceduralBanner.mount === 'vertical' ||
                                            (cur.kind === 'manuela' && (cur.proceduralBanner.heightM ?? 0) >= 6);
                                          cur.proceduralBanner.artwork = {
                                            source: 'image',
                                            url: img.blobUrl,
                                            fit: isVert ? 'contain' : 'cover',
                                            style: isVert ? 'handPainted' : 'printed',
                                            cutout: isVert,
                                          };
                                        }
                                        return cur;
                                      });
                                    });
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            </>
                          )}

                          {el.proceduralSeats && (
                            <>
                              <label className="st-field">
                                מפלס / אזור ביציע
                                <select
                                  value=""
                                  onChange={(e) => {
                                    const reg = e.target.value as SpanRegionQuery;
                                    const ctrl = controllerRef.current;
                                    if (!ctrl || !reg) return;
                                    const span = ctrl.resolveSpan(el.stand ?? activeStand, reg);
                                    updateElement(el.id, (cur) => {
                                      if (cur.proceduralSeats) cur.proceduralSeats.where = span.where;
                                      return cur;
                                    });
                                  }}
                                >
                                  <option value="">שנה מפלס / אזור…</option>
                                  {(Object.keys(REGION_LABELS_HE) as SpanRegionQuery[]).map((r) => (
                                    <option key={r} value={r}>
                                      {REGION_LABELS_HE[r]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="st-field">
                                דוגמה
                                <select
                                  value={el.proceduralSeats.mode}
                                  onChange={(e) => {
                                    const mode = e.target.value;
                                    updateElement(el.id, (cur) => {
                                      const st = cur.stand ?? activeStand;
                                      const where = cur.proceduralSeats?.where;
                                      if (mode === 'solid') cur.proceduralSeats = { mode: 'solid', stand: st, where, colorId: 'primary' };
                                      else if (mode === 'stripes')
                                        cur.proceduralSeats = { mode: 'stripes', stand: st, where, colorIds: ['primary', 'secondary'], orientation: 'vertical', stripes: 9 };
                                      else if (mode === 'checkerboard')
                                        cur.proceduralSeats = { mode: 'checkerboard', stand: st, where, colorIds: ['primary', 'secondary'], cols: 12, rowsCount: 4 };
                                      else if (mode === 'text')
                                        cur.proceduralSeats = { mode: 'text', stand: st, where, text: club.yearText, fgColorId: 'secondary', bgColorId: 'primary' };
                                      return cur;
                                    });
                                  }}
                                >
                                  <option value="checkerboard">שחמט</option>
                                  <option value="stripes">פסים</option>
                                  <option value="text">פסיפס כיתוב</option>
                                  <option value="solid">צבע אחיד</option>
                                </select>
                              </label>
                              {el.proceduralSeats.mode === 'text' && (
                                <label className="st-field">
                                  טקסט פסיפס
                                  <input
                                    type="text"
                                    value={el.proceduralSeats.text}
                                    onChange={(e) => {
                                      const txt = e.target.value;
                                      updateElement(el.id, (cur) => {
                                        if (cur.proceduralSeats?.mode === 'text') cur.proceduralSeats.text = txt;
                                        return cur;
                                      });
                                    }}
                                  />
                                </label>
                              )}
                              <label className="st-upload-dashed">
                                המר תמונה לפסיפס מושבים
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp"
                                  hidden
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (!f) return;
                                    void prepareLocalImage(f)
                                      .then((img) => {
                                        lastImageRef.current = img;
                                        return imageUrlToPhotoMosaic(img.blobUrl, blueprint.palette, 296, 72, 3.1);
                                      })
                                      .then(({ grid, mergedPalette }) => {
                                        const next = structuredClone(blueprint);
                                        next.palette = mergedPalette;
                                        const cur = next.elements.find((item) => item.id === el.id);
                                        if (cur) {
                                          cur.colors = grid.palette;
                                          cur.proceduralSeats = {
                                            mode: 'rleMosaic',
                                            stand: cur.stand ?? activeStand,
                                            where: cur.proceduralSeats?.where,
                                            grid,
                                          };
                                        }
                                        void syncBlueprintTo3D(next, true);
                                      });
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            </>
                          )}

                          {el.kind === 'pyro' && (
                            <>
                              {el.placement?.seats?.length ? (
                                <p className="st-empty" style={{ padding: '4px 0' }}>
                                  מצויר ישירות על היציע ({el.placement.seats.length} נקודות)
                                </p>
                              ) : (
                                <>
                                  <div className="st-row-2">
                                    <label className="st-field">
                                      סוג פירוטכניקה
                                      <select
                                        value={
                                          el.placement?.strobe
                                            ? 'strobes'
                                            : el.placement?.forwardM
                                              ? 'pitchFlares'
                                              : el.colors?.[0] === 'white'
                                                ? 'magnesiumFlares'
                                                : 'handFlares'
                                        }
                                        onChange={(e) => {
                                          const preset = e.target.value as
                                            | 'handFlares'
                                            | 'strobes'
                                            | 'magnesiumFlares'
                                            | 'pitchFlares';
                                          updateElement(el.id, (cur) => {
                                            const prevBlocks = cur.placement?.blocks;
                                            return createPyroPreset({
                                              id: cur.id,
                                              preset,
                                              stand: cur.stand ?? activeStand,
                                              where: prevBlocks?.length ? { blocks: prevBlocks } : undefined,
                                              pattern: cur.placement?.pattern ?? (preset === 'strobes' ? 'edges' : 'front-line'),
                                              shapeText: cur.placement?.shapeText,
                                              count: cur.placement?.count ?? 32,
                                              colorId: preset === 'strobes' || preset === 'magnesiumFlares' ? 'white' : 'primary',
                                            });
                                          });
                                        }}
                                      >
                                        <option value="handFlares">🔥 אבוקות ימיות (אש + עשן)</option>
                                        <option value="strobes">⚡ פלאשים לבנים (סטרובים)</option>
                                        <option value="magnesiumFlares">✨ מגנזיום לבן (רציף)</option>
                                        <option value="pitchFlares">⚽ אבוקות לקו הדשא</option>
                                      </select>
                                    </label>
                                    <label className="st-field">
                                      תבנית פיזור
                                      <select
                                        value={el.placement?.pattern ?? 'front-line'}
                                        onChange={(e) => {
                                          const pattern = e.target.value as PyroPatternId;
                                          updateElement(el.id, (cur) => {
                                            cur.placement = {
                                              ...(cur.placement ?? {}),
                                              fromEntrance: undefined,
                                              toEntrance: undefined,
                                              spanU: undefined,
                                              pattern,
                                              ...(pattern === 'text' && !cur.placement?.shapeText
                                                ? { shapeText: 'UH99' }
                                                : {}),
                                            };
                                            return cur;
                                          });
                                        }}
                                      >
                                        {(Object.keys(PYRO_PATTERN_LABELS_HE) as PyroPatternId[]).map((p) => (
                                          <option key={p} value={p}>
                                            {PYRO_PATTERN_LABELS_HE[p]}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  </div>
                                  {el.placement?.pattern === 'text' && (
                                    <label className="st-field">
                                      כיתוב באבוקות / פלאשים (לדוגמה UH99, 1923, הפועל)
                                      <input
                                        type="text"
                                        maxLength={18}
                                        dir="auto"
                                        placeholder="UH99"
                                        value={el.placement?.shapeText ?? ''}
                                        onChange={(e) =>
                                          updateElement(el.id, (cur) => {
                                            cur.placement = {
                                              ...(cur.placement ?? {}),
                                              pattern: 'text',
                                              shapeText: e.target.value,
                                            };
                                            return cur;
                                          })
                                        }
                                      />
                                    </label>
                                  )}
                                  <label className="st-field">
                                    מפלס / אזור ביציע
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        const reg = e.target.value as SpanRegionQuery;
                                        const ctrl = controllerRef.current;
                                        if (!ctrl || !reg) return;
                                        const span = ctrl.resolveSpan(el.stand ?? activeStand, reg);
                                        updateElement(el.id, (cur) => {
                                          cur.placement = {
                                            ...(cur.placement ?? {}),
                                            fromEntrance: undefined,
                                            toEntrance: undefined,
                                            spanU: undefined,
                                            blocks: reg === 'all' ? undefined : span.where.blocks,
                                          };
                                          return cur;
                                        });
                                      }}
                                    >
                                      <option value="">
                                        {el.placement?.blocks?.length ? `מוגבל ל־${el.placement.blocks.length} גושים (שנה…)` : 'כל היציע (שנה מפלס…)'}
                                      </option>
                                      {(Object.keys(REGION_LABELS_HE) as SpanRegionQuery[]).map((r) => (
                                        <option key={r} value={r}>
                                          {REGION_LABELS_HE[r]}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="st-field">
                                    כמות: {el.placement?.count ?? 24}
                                    <input
                                      type="range"
                                      min={4}
                                      max={STUDIO_CAPS.maxFlaresPerElement}
                                      value={el.placement?.count ?? 24}
                                      onChange={(e) => {
                                        const count = Number(e.target.value);
                                        updateElement(el.id, (cur) => {
                                          cur.placement = { ...(cur.placement ?? {}), count };
                                          return cur;
                                        });
                                      }}
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    className="st-btn st-btn-primary"
                                    style={{ width: '100%', justifyContent: 'center' }}
                                    onClick={() => {
                                      setHoveredElementId(null);
                                      handleFocus(stand);
                                      if (blueprint && (blueprint.lighting !== 'night' || el.hidden)) {
                                        const next = structuredClone(blueprint);
                                        next.lighting = 'night';
                                        const target = next.elements.find((x) => x.id === el.id);
                                        if (target) target.hidden = false;
                                        void syncBlueprintTo3D(next, true);
                                      }
                                    }}
                                  >
                                    ⚡ בדוק פירוטכניקה בלילה
                                  </button>
                                </>
                              )}
                            </>
                          )}

                          {el.kind === 'smoke' && (
                            <>
                              <div className="st-row-2">
                                <label className="st-field">
                                  סוג עשן
                                  <select
                                    value={(el.emitters ?? 0) > 0 ? 'smokeBombs' : 'flareSmoke'}
                                    onChange={(e) => {
                                      const preset = e.target.value as 'smokeBombs' | 'flareSmoke';
                                      updateElement(el.id, (cur) => {
                                        const prevBlocks = cur.region?.blocks;
                                        return createSmokePreset({
                                          id: cur.id,
                                          preset,
                                          stand: cur.stand ?? activeStand,
                                          where: prevBlocks?.length ? { blocks: prevBlocks } : undefined,
                                          colorId: cur.colors?.[0] ?? (preset === 'smokeBombs' ? 'primary' : 'secondary'),
                                          emitters: preset === 'smokeBombs' ? Math.max(12, cur.emitters ?? 16) : 0,
                                        });
                                      });
                                    }}
                                  >
                                    <option value="smokeBombs">💨 רימוני עשן צבעוני</option>
                                    <option value="flareSmoke">🌫️ עשן אבוקות עדין</option>
                                  </select>
                                </label>
                                <label className="st-field">
                                  צבע עשן
                                  <select
                                    value={el.colors?.[0] ?? 'primary'}
                                    onChange={(e) => {
                                      const colorId = e.target.value;
                                      updateElement(el.id, (cur) => {
                                        cur.colors = [colorId];
                                        return cur;
                                      });
                                    }}
                                  >
                                    <option value="primary">צבע ראשי (מועדון)</option>
                                    <option value="secondary">צבע משני</option>
                                    <option value="accent">צבע שלישי</option>
                                    <option value="white">לבן</option>
                                  </select>
                                </label>
                              </div>
                              <label className="st-field">
                                מפלס / אזור ביציע
                                <select
                                  value=""
                                  onChange={(e) => {
                                    const reg = e.target.value as SpanRegionQuery;
                                    const ctrl = controllerRef.current;
                                    if (!ctrl || !reg) return;
                                    const span = ctrl.resolveSpan(el.stand ?? activeStand, reg);
                                    updateElement(el.id, (cur) => {
                                      cur.region = {
                                        ...(cur.region ?? {}),
                                        blocks: reg === 'all' ? undefined : span.where.blocks,
                                      };
                                      return cur;
                                    });
                                  }}
                                >
                                  <option value="">
                                    {el.region?.blocks?.length ? `מוגבל ל־${el.region.blocks.length} גושים (שנה…)` : 'כל היציע (שנה מפלס…)'}
                                  </option>
                                  {(Object.keys(REGION_LABELS_HE) as SpanRegionQuery[]).map((r) => (
                                    <option key={r} value={r}>
                                      {REGION_LABELS_HE[r]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="st-field">
                                צפיפות עשן: {Math.round((el.density ?? 0.72) * 100)}%
                                <input
                                  type="range"
                                  min={15}
                                  max={100}
                                  value={Math.round((el.density ?? 0.72) * 100)}
                                  onChange={(e) => {
                                    const density = Number(e.target.value) / 100;
                                    updateElement(el.id, (cur) => {
                                      cur.density = density;
                                      return cur;
                                    });
                                  }}
                                />
                              </label>
                              {(el.emitters ?? 0) > 0 && (
                                <label className="st-field">
                                  כמות רימוני עשן: {el.emitters ?? 16}
                                  <input
                                    type="range"
                                    min={4}
                                    max={36}
                                    value={el.emitters ?? 16}
                                    onChange={(e) => {
                                      const emitters = Number(e.target.value);
                                      updateElement(el.id, (cur) => {
                                        cur.emitters = emitters;
                                        return cur;
                                      });
                                    }}
                                  />
                                </label>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </aside>

        {/* Left Main Viewport: Live 3D Stadium */}
        <main
          className={`st-viewport ${dragOver ? 'drag-over' : ''} ${brushTool !== 'orbit' ? 'painting' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleFileChosen(file, true);
          }}
        >
          <canvas
            key={`${stadiumId}:${tenantId ?? ''}`}
            ref={canvasRef}
            className="st-canvas"
            onPointerDown={(e) => {
              if (e.button === 0) setCtxMenu(null);
              if (brushTool === 'orbit') {
                if (e.button === 0) {
                  isDraggingOrbitRef.current = true;
                  orbitDownRef.current = { x: e.clientX, y: e.clientY };
                }
                return;
              }
              if (e.button !== 0) return;
              if (brushTool === 'move') {
                const ctrl = controllerRef.current;
                const curBp = blueprintRef.current;
                if (!ctrl || !curBp) return;
                const picked = ctrl.pickElementAt(e.clientX, e.clientY);
                if (!picked) return;
                const el = curBp.elements.find((x) => x.id === picked);
                if (!el) return;
                const stand = el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand ?? activeStand;
                const startU = ctrl.pickStandUAt(e.clientX, e.clientY, stand);
                setSelectedLayerId(el.id);
                setHoveredElementId(el.id);
                setActiveTab('layers');
                if (startU !== null) {
                  const initSpan: [number, number] =
                    el.proceduralBanner?.where?.spanU ??
                    el.proceduralSeats?.where?.spanU ??
                    el.placement?.spanU ??
                    el.region?.spanU ??
                    [0.2, 0.8];
                  dragMoveRef.current = { elementId: el.id, stand, startU, initSpan };
                }
                return;
              }
              isPaintingRef.current = true;
              stampBrushAt(e.clientX, e.clientY, true);
            }}
            onPointerMove={(e) => {
              if (brushTool === 'move') {
                const ctrl = controllerRef.current;
                if (!ctrl) return;
                const drag = dragMoveRef.current;
                if (drag) {
                  const now = performance.now();
                  if (now - lastPaintMsRef.current < 55) return;
                  lastPaintMsRef.current = now;
                  const curU = ctrl.pickStandUAt(e.clientX, e.clientY, drag.stand);
                  if (curU === null) return;
                  const w = drag.initSpan[1] - drag.initSpan[0];
                  const du = curU - drag.startU;
                  const u0 = Math.max(0, Math.min(1 - w, drag.initSpan[0] + du));
                  setElementSpanU(drag.elementId, [u0, u0 + w], false);
                  return;
                }
                const now = performance.now();
                if (now - lastHoverMsRef.current < 75) return;
                lastHoverMsRef.current = now;
                setHoveredElementId(ctrl.pickElementAt(e.clientX, e.clientY));
                return;
              }
              if (brushTool !== 'orbit') {
                if (isPaintingRef.current) stampBrushAt(e.clientX, e.clientY, false);
                return;
              }
              if (isDraggingOrbitRef.current || ctxMenu) return;
              const now = performance.now();
              if (now - lastHoverMsRef.current < 75) return;
              lastHoverMsRef.current = now;
              const picked = controllerRef.current?.pickElementAt(e.clientX, e.clientY) ?? null;
              setHoveredElementId(picked);
            }}
            onPointerUp={(e) => {
              if (dragMoveRef.current && blueprintRef.current) {
                void syncBlueprintTo3D(blueprintRef.current, true);
                dragMoveRef.current = null;
              }
              if (brushTool === 'orbit' && e.button === 0 && orbitDownRef.current) {
                const moved = Math.hypot(e.clientX - orbitDownRef.current.x, e.clientY - orbitDownRef.current.y);
                orbitDownRef.current = null;
                if (moved < 6) {
                  const now = performance.now();
                  const prev = lastOrbitTapRef.current;
                  if (prev && now - prev.time < 340 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 12) {
                    lastOrbitTapRef.current = null;
                    const hit = controllerRef.current?.zoomToStandAt(e.clientX, e.clientY);
                    if (hit) {
                      setCtxMenu(null);
                      setCameraFocus(hit.stand);
                      setActiveGate(null);
                      setActiveStand((cur) => {
                        if (cur !== hit.stand) setActiveTier('all');
                        return hit.stand;
                      });
                    }
                  } else {
                    lastOrbitTapRef.current = { time: now, x: e.clientX, y: e.clientY };
                  }
                }
              }
              isPaintingRef.current = false;
              isDraggingOrbitRef.current = false;
            }}
            onPointerLeave={() => {
              dragMoveRef.current = null;
              orbitDownRef.current = null;
              isPaintingRef.current = false;
              isDraggingOrbitRef.current = false;
              if (!ctxMenu) setHoveredElementId(null);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              const ctrl = controllerRef.current;
              if (!ctrl) return;
              const picked = ctrl.pickElementAt(e.clientX, e.clientY);
              if (!picked) {
                setCtxMenu(null);
                return;
              }
              setHoveredElementId(picked);
              setCtxMenu({ x: e.clientX, y: e.clientY, elementId: picked });
            }}
          />

          {ready && brushTool === 'orbit' && hoveredElementId && !ctxMenu && blueprint && (() => {
            const el = blueprint.elements.find((x) => x.id === hoveredElementId);
            if (!el) return null;
            return (
              <div className="st-hover-pill">
                <span>{describeElement(el)}</span>
                <small>קליק ימני לאפשרויות · Del למחיקה</small>
              </div>
            );
          })()}

          {ready && brushTool !== 'orbit' && (
            <div className="st-brush-hint">
              {brushTool === 'move'
                ? '✋ לחץ וגרור כל שלט או שכבה שמאלה/ימינה על היציע · לחץ "סובב" לחזרה למצלמה'
                : brushTool === 'flare'
                  ? '🔥 לחץ או גרור ישירות על היציע להצבת אבוקות · לחץ "סובב" לחזרה למצלמה'
                  : '⚡ לחץ או גרור ישירות על היציע להצבת פלאשים לבנים · לחץ "סובב" לחזרה למצלמה'}
            </div>
          )}

          {/* Floating 3D Click/Paint/Move Dock */}
          {ready && (
            <div className="st-brush-dock" role="toolbar" aria-label="כלי עיצוב ישיר על היציע">
              <button
                type="button"
                className={`st-brush-btn ${brushTool === 'orbit' ? 'on' : ''}`}
                onClick={() => setBrushTool('orbit')}
              >
                סובב מצלמה
              </button>
              <button
                type="button"
                className={`st-brush-btn ${brushTool === 'move' ? 'on' : ''}`}
                onClick={() => setBrushTool((t) => (t === 'move' ? 'orbit' : 'move'))}
                title="גרור שלטים ושכבות ימינה ושמאלה ישירות על היציע כמו בפוטושופ"
              >
                ✋ הזז אובייקט
              </button>
              <span className="st-brush-sep" />
              <button
                type="button"
                className={`st-brush-btn ${brushTool === 'flare' ? 'on' : ''}`}
                onClick={() => setBrushTool((t) => (t === 'flare' ? 'orbit' : 'flare'))}
                title="לחץ או גרור על היציע כדי למקם אבוקות בדיוק איפה שתרצה"
              >
                🔥 צבע אבוקות
              </button>
              <button
                type="button"
                className={`st-brush-btn ${brushTool === 'strobe' ? 'on-strobe' : ''}`}
                onClick={() => setBrushTool((t) => (t === 'strobe' ? 'orbit' : 'strobe'))}
                title="לחץ או גרור על היציע כדי למקם פלאשים לבנים בדיוק איפה שתרצה"
              >
                ⚡ צבע פלאשים
              </button>
              <span className="st-brush-sep" />
              <button
                type="button"
                className={`st-brush-btn ${hasFireworks ? 'on-fw' : ''}`}
                onClick={handleToggleFireworks}
                title="הפעל או כבה זיקוקים מעל היציע"
              >
                🎆 זיקוקים
              </button>
              {hasVerticalManuela && (
                <>
                  <span className="st-brush-sep" />
                  <button
                    type="button"
                    className="st-brush-btn"
                    onClick={() => controllerRef.current?.replayHoist()}
                    title="הפעל מחדש את אנימציית ההרמה של המנואלה על חבלים"
                  >
                    ⬆️ הרם מנואלה
                  </button>
                  {activeImageManuela?.proceduralBanner?.artwork.source === 'image' && (
                    <>
                      <button
                        type="button"
                        className={`st-brush-btn ${(activeImageManuela.proceduralBanner.artwork.style ?? 'handPainted') === 'handPainted' ? 'on' : ''}`}
                        onClick={handleToggleManuelaStyle}
                        title="החלף בין מנואלה צבועה ביד (אמיתית) להדפסה מלאה"
                      >
                        {(activeImageManuela.proceduralBanner.artwork.style ?? 'handPainted') === 'handPainted'
                          ? '🎨 צבוע ביד'
                          : '🖨️ הדפסה מלאה'}
                      </button>
                      <button
                        type="button"
                        className={`st-brush-btn ${(activeImageManuela.proceduralBanner.artwork.cutout ?? true) ? 'on' : ''}`}
                        onClick={handleToggleManuelaCutout}
                        title="החלף בין חיתוך רקע חכם ב-AI למנואלה מרובעת (1:1)"
                      >
                        {(activeImageManuela.proceduralBanner.artwork.cutout ?? true)
                          ? '✂️ חיתוך רקע AI'
                          : '⬜ מנואלה מרובעת'}
                      </button>
                    </>
                  )}
                </>
              )}
              {hasPaintedPyro && (
                <>
                  <span className="st-brush-sep" />
                  <button
                    type="button"
                    className="st-brush-btn"
                    onClick={handleClearPaintedPyro}
                    title="נקה אבוקות ופלאשים שצוירו עם המברשת"
                  >
                    🧹 נקה מברשת
                  </button>
                </>
              )}
            </div>
          )}

          {ready && (
            <div className="st-mobile-pill">👁️ מצב צפייה · עריכה מלאה במחשב</div>
          )}

          {/* Floating Minimal Top Viewport Controls */}
          <div className="st-vp-bar">
            <div className="st-seg">
              <button
                type="button"
                className={cameraFocus === 'aerial' ? 'on' : ''}
                onClick={() => handleFocus('aerial')}
              >
                360° אווירי
              </button>
              <button
                type="button"
                className={cameraFocus === 'midfield' ? 'on' : ''}
                title="מרכז המגרש — סיבוב 360° מגובה הדשא"
                onClick={() => handleFocus('midfield')}
              >
                מרכז המגרש
              </button>
              {availableStands.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={cameraFocus === s ? 'on' : ''}
                  onClick={() => handleFocus(s)}
                >
                  {standLabels[s]}
                </button>
              ))}
            </div>

            <div className="st-seg">
              {(
                [
                  ['day', 'יום'],
                  ['golden', 'שקיעה'],
                  ['night', 'לילה'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={blueprint?.lighting === mode ? 'on' : ''}
                  onClick={() => handleLightingChange(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {ready && blueprint?.show && (
            <div className="st-show-bar" dir="rtl">
              <div className="st-seg">
                <button
                  type="button"
                  className={showState.playing ? 'on' : ''}
                  onClick={() => {
                    const p = controllerRef.current?.getShowPlayer();
                    if (!p) return;
                    if (p.playing()) p.pause();
                    else p.play();
                    setShowState({ time: p.time(), playing: p.playing() });
                  }}
                >
                  {showState.playing ? '⏸ השהה' : '▶ נגן'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const p = controllerRef.current?.getShowPlayer();
                    if (!p) return;
                    p.seek(blueprint.show?.playFrom ?? blueprint.show?.rest ?? 0);
                    p.play();
                    setShowState({ time: p.time(), playing: p.playing() });
                  }}
                >
                  ↺ מהתחלה
                </button>
                {blueprint.show.chapters?.map((ch, idx) => {
                  const nextT = blueprint.show?.chapters?.[idx + 1]?.t ?? Number.POSITIVE_INFINITY;
                  const active = showState.time >= ch.t && showState.time < nextT;
                  return (
                    <button
                      key={`${ch.t}-${ch.title.en}`}
                      type="button"
                      className={active ? 'on' : ''}
                      onClick={() => {
                        const p = controllerRef.current?.getShowPlayer();
                        if (!p) return;
                        p.seek(ch.t + (idx > 0 ? 0.4 : 0));
                        setShowState({ time: p.time(), playing: p.playing() });
                      }}
                    >
                      {ch.title.he}
                    </button>
                  );
                })}
                <span className="st-show-clock">
                  {showState.time.toFixed(1)}s / {blueprint.show.end}s
                </span>
              </div>
            </div>
          )}

          {ready && stats && (
            <div className="st-hud">
              <span>{activeStandsCount} יציעים פעילים</span>
              <span>·</span>
              <span>{stats.totalMappedSeats.toLocaleString()} מושבים</span>
              <span>·</span>
              <span>{stats.compileMs}ms</span>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="st-toast" role="status">
              <span>{warnings[0]}</span>
              <button type="button" onClick={() => setWarnings([])}>
                ✕
              </button>
            </div>
          )}

          {dragOver && (
            <div className="st-overlay">
              <div className="st-overlay-card">
                <strong>שחרר את התמונה כאן</strong>
                <span>נלביש אותה על {standLabels[activeStand]} כדגל פריסה או פסיפס פלקטים</span>
              </div>
            </div>
          )}

          {!ready && (
            <div className="st-overlay">
              <div className="st-overlay-card">
                <strong>{loadError ? 'שגיאה בטעינת האצטדיון' : loadLabel}</strong>
                {loadError ? (
                  <p>{loadError}</p>
                ) : (
                  <div className="st-bar-track">
                    <div className="st-bar-fill" style={{ width: `${loadPct}%` }} />
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Dropped Image Placement Modal */}
      {dropModalImg && (
        <div className="st-modal-bg" onClick={() => setDropModalImg(null)}>
          <div className="st-modal" onClick={(e) => e.stopPropagation()}>
            <h3>הלבשת תמונה על {standLabels[activeStand]}</h3>
            <div className="st-modal-img">
              <img src={dropModalImg.blobUrl} alt={dropModalImg.name} />
            </div>
            <div className="st-modal-btns">
              <button
                type="button"
                className="st-btn st-btn-primary"
                onClick={() => {
                  const chosen = dropModalImg;
                  setDropModalImg(null);
                  setActiveTab('ai');
                  if (chosen) {
                    void handleSendPrompt(`שחזר את התפאורה שבתמונה על ${standLabels[activeStand]}`, chosen);
                  }
                }}
              >
                🤖 שחזר תפאורה עם AI
              </button>
              <button type="button" className="st-btn st-btn-ghost" onClick={() => void applyDroppedImageAs('dropBanner')}>
                דגל פריסה תלת־ממדי
              </button>
              <button type="button" className="st-btn st-btn-ghost" onClick={() => void applyDroppedImageAs('frontBanner')}>
                שלט חזית
              </button>
              <button type="button" className="st-btn st-btn-ghost" onClick={() => void applyDroppedImageAs('mosaic')}>
                פסיפס פלקטים
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right-Click Context Menu for 3D Objects & Layers */}
      {ctxMenu && blueprint && (() => {
        const el = blueprint.elements.find((x) => x.id === ctxMenu.elementId);
        if (!el) return null;
        const stand = el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand ?? activeStand;
        const left = Math.min(ctxMenu.x, window.innerWidth - 220);
        const top = Math.min(ctxMenu.y, window.innerHeight - 230);
        return (
          <div
            className="st-ctx-menu"
            style={{ left, top }}
            role="menu"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="st-ctx-title">{describeElement(el)}</div>
            <button
              type="button"
              className="st-ctx-item"
              onClick={() => {
                setSelectedLayerId(el.id);
                setLayerStandFilter(stand);
                setActiveTab('layers');
                setCtxMenu(null);
              }}
            >
              ✏️ ערוך שכבה
            </button>
            <button
              type="button"
              className="st-ctx-item"
              onClick={() => {
                handleFocus(stand);
                setCtxMenu(null);
              }}
            >
              🎯 התמקד ב{standLabels[stand]}
            </button>
            <button
              type="button"
              className="st-ctx-item"
              onClick={() => {
                toggleElementHidden(el.id);
                setCtxMenu(null);
              }}
            >
              {el.hidden ? '👁️ הצג שכבה' : '🙈 הסתר שכבה'}
            </button>
            <button
              type="button"
              className="st-ctx-item"
              onClick={() => {
                duplicateElement(el.id);
                setCtxMenu(null);
              }}
            >
              📋 שכפל שכבה
            </button>
            <div className="st-ctx-sep" />
            <button
              type="button"
              className="st-ctx-item danger"
              onClick={() => removeElement(el.id)}
            >
              🗑️ מחק שכבה
            </button>
          </div>
        );
      })()}

      {/* Save / Share / Import Modal */}
      {shareModal.open && blueprint && (
        <div className="st-modal-bg" onClick={() => setShareModal({ open: false })}>
          <div className={shareModal.reel ? "st-modal st-reel" : "st-modal"} role="dialog" aria-modal="true" aria-label="שמור ושתף" onClick={(e) => e.stopPropagation()}>
            {shareModal.reel && controllerRef.current ? (
              <ReelExport blueprint={blueprint} controller={controllerRef.current} endpoint={getApiBase()}
                devKey={isLocalDev && !getApiBase() ? devApiKey : ''}
                back={() => setShareModal(s => ({ ...s, reel: false }))} />
            ) : <>
            <h3>{blueprint.title.he}</h3>
            {shareModal.thumb && (
              <div className="st-modal-img">
                <img src={shareModal.thumb} alt={blueprint.title.he} />
              </div>
            )}
            <p className="st-modal-sub">
              הטיוטה שמורה אוטומטית בדפדפן (כולל תמונות שהעלית). אפשר לשתף קישור ישיר, להוריד תמונה או לייבא Blueprint.
            </p>
            <button type="button" className="st-btn st-btn-primary st-reel-entry"
              disabled={busy || appliedElements !== blueprint.elements}
              onClick={() => setShareModal(s => ({ ...s, reel: true }))}>
              <span>▶ יצירת סרטון היילייטס</span><span dir="ltr">TikTok · Reels</span>
            </button>
            {shareModal.linkWarning && <p className="st-modal-warn">{shareModal.linkWarning}</p>}
            <div className="st-modal-btns">
              <button type="button" className="st-btn st-btn-ghost" onClick={() => void handleCopyShareLink()}>
                {shareModal.linkCopied ? '✓ הקישור הועתק' : '🔗 העתק קישור שיתוף'}
              </button>
              <button type="button" className="st-btn st-btn-ghost" onClick={handleDownloadSnapshot}>
                הורד תמונת PNG
              </button>
              <button
                type="button"
                className="st-btn st-btn-ghost"
                onClick={() => {
                  void navigator.clipboard.writeText(JSON.stringify(blueprint, null, 2)).then(() => {
                    setShareModal((s) => ({ ...s, copied: true }));
                  });
                }}
              >
                {shareModal.copied ? '✓ JSON הועתק' : 'העתק Blueprint'}
              </button>
              <button
                type="button"
                className="st-btn st-btn-ghost"
                onClick={() => setShareModal((s) => ({ ...s, importOpen: !s.importOpen, importError: undefined }))}
              >
                📥 ייבא JSON
              </button>
              <button type="button" className="st-btn st-btn-ghost" onClick={() => setShareModal({ open: false })}>
                סגור
              </button>
            </div>
            {shareModal.importOpen && (
              <div className="st-import-box">
                <textarea
                  dir="ltr"
                  rows={5}
                  placeholder='{"version":1,"stadium":"bloomfield",...}'
                  value={shareModal.importText ?? ''}
                  onChange={(e) => setShareModal((s) => ({ ...s, importText: e.target.value, importError: undefined }))}
                />
                {shareModal.importError && <p className="st-modal-err">{shareModal.importError}</p>}
                <button type="button" className="st-btn st-btn-primary" onClick={handleImportBlueprint}>
                  טען Blueprint לסצנה
                </button>
              </div>
            )}
            </>}
          </div>
        </div>
      )}
    </div>
  );
}
