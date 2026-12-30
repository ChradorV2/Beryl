import { useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import {
  AIRING_BADGE_CLASSES,
  STATUS_BADGE_CLASSES,
  estimateAiringFinale,
  extractFilename,
  findLocalEpisodeGaps,
  formatEpisodeNyaaQuery,
  formatFileSize,
  formatFinaleCountdown,
  formatMalDateRange,
  formatRemainingWatchTime,
  formatSeasonLabel,
} from "../lib/animeHelpers";
import { convertFileSrc, tauriApi } from "../lib/tauri";
import {
  AIRING_STATUS_LABELS,
  ANIME_STATUS_LABELS,
  SERVICE_LABELS,
  type AnimeDetailPayload,
  type AnimePatch,
  type AnimeStatus,
  type CatalogAnime,
  type RecommendedAnime,
  type RelatedMediaItem,
} from "../lib/types";
import { useAppStore } from "../store/appStore";
import { AnimeCharactersSection } from "./AnimeCharactersSection";
import { CopyTitleButton } from "./CopyTitleButton";
import { ANIME_TAG_SUGGESTIONS, CustomTagEditor } from "./CustomTagEditor";
import { DualProgressBar } from "./DualProgressBar";
import { EntityHistorySection } from "./EntityHistorySection";
import { RelatedEntriesSection, openRelatedMediaInApp } from "./RelatedEntriesSection";
import { ReliablePoster } from "./ReliablePoster";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";
import { ScoreSelect } from "./ScoreSelect";

export function AnimeDetailModal() {
  const selectedAnimeId = useAppStore((s) => s.selectedAnimeId);
  const setSelectedAnimeId = useAppStore((s) => s.setSelectedAnimeId);
  const visibleAnimeIds = useAppStore((s) => s.visibleAnimeIds);
  const animeList = useAppStore((s) => s.animeList);
  const mangaList = useAppStore((s) => s.mangaList);
  const updateAnimeProgress = useAppStore((s) => s.updateAnimeProgress);
  const upsertAnimeEntry = useAppStore((s) => s.upsertAnimeEntry);
  const openTorrentsSearch = useAppStore((s) => s.openTorrentsSearch);
  const addToast = useAppStore((s) => s.addToast);
  const isDropHoveredGlobal = useAppStore(
    (s) => selectedAnimeId !== null && s.hoveredDropAnimeId === selectedAnimeId,
  );
  const lastScanReport = useAppStore((s) => s.lastScanReport);
  const assignAnimeFolderFromDrop = useAppStore((s) => s.assignAnimeFolderFromDrop);

  const [detail, setDetail] = useState<AnimeDetailPayload | null>(null);
  const [isLocalDragOver, setIsLocalDragOver] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerErrored, setBannerErrored] = useState(false);

  const [status, setStatus] = useState<AnimeStatus>("watching");
  const [episodesWatched, setEpisodesWatched] = useState(0);
  const [score, setScore] = useState(0);
  const [notes, setNotes] = useState("");
  const [isRewatching, setIsRewatching] = useState(false);
  const [numTimesRewatched, setNumTimesRewatched] = useState(0);
  const [userStartDate, setUserStartDate] = useState("");
  const [userFinishDate, setUserFinishDate] = useState("");
  const [customTags, setCustomTags] = useState<string[]>([]);
  const [trackingSaveStatus, setTrackingSaveStatus] = useState<"idle" | "saving" | "saved">("idle");

  const [assignedFolder, setAssignedFolder] = useState("");
  const [customAliases, setCustomAliases] = useState<string[]>([]);
  const [aliasDraft, setAliasDraft] = useState("");
  const [episodeOffset, setEpisodeOffset] = useState<number>(0);
  const [ignorePatterns, setIgnorePatterns] = useState<string[]>([]);
  const [ignorePatternDraft, setIgnorePatternDraft] = useState("");
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [overrideSaveStatus, setOverrideSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const notesDebounceRef = useRef<number | null>(null);
  const folderDebounceRef = useRef<number | null>(null);
  const trackingSavedTimerRef = useRef<number | null>(null);
  const overrideSavedTimerRef = useRef<number | null>(null);
  const lastSavedNotesRef = useRef("");
  const lastSavedFolderRef = useRef("");
  const [playingFilePath, setPlayingFilePath] = useState<string | null>(null);
  const [similarAnime, setSimilarAnime] = useState<RecommendedAnime[]>([]);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState(false);
  const [addingSimilarKey, setAddingSimilarKey] = useState<string | null>(null);
  const [isLoadingSynopsis, setIsLoadingSynopsis] = useState(false);
  const [relatedTitles, setRelatedTitles] = useState<RelatedMediaItem[]>([]);
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);
  const [showOverrides, setShowOverrides] = useState(false);
  const [showLocalEpisodes, setShowLocalEpisodes] = useState(false);

  useEffect(() => {
    const clearPendingTimers = () => {
      if (notesDebounceRef.current !== null) {
        window.clearTimeout(notesDebounceRef.current);
        notesDebounceRef.current = null;
      }
      if (folderDebounceRef.current !== null) {
        window.clearTimeout(folderDebounceRef.current);
        folderDebounceRef.current = null;
      }
      if (trackingSavedTimerRef.current !== null) {
        window.clearTimeout(trackingSavedTimerRef.current);
        trackingSavedTimerRef.current = null;
      }
      if (overrideSavedTimerRef.current !== null) {
        window.clearTimeout(overrideSavedTimerRef.current);
        overrideSavedTimerRef.current = null;
      }
    };

    clearPendingTimers();
    if (selectedAnimeId === null) {
      setDetail(null);
      setLoadError(null);
      setSimilarAnime([]);
      setIsLoadingSimilar(false);
      setIsLoadingSynopsis(false);
      setRelatedTitles([]);
      setIsLoadingRelated(false);
      setShowOverrides(false);
      setShowLocalEpisodes(false);
      setTrackingSaveStatus("idle");
      setOverrideSaveStatus("idle");
      return;
    }

    let cancelled = false;
    const targetAnimeId = selectedAnimeId;
    setDetail(null);
    setIsLoading(true);
    setLoadError(null);
    setBannerErrored(false);
    setSimilarAnime([]);
    setIsLoadingSimilar(true);
    setIsLoadingSynopsis(false);
    setRelatedTitles([]);
    setIsLoadingRelated(false);
    setShowOverrides(false);
    setShowLocalEpisodes(false);
    setTrackingSaveStatus("idle");
    setOverrideSaveStatus("idle");

    tauriApi
      .getAnimeDetail(targetAnimeId)
      .then((payload) => {
        if (cancelled) return;
        setDetail(payload);
        setStatus(payload.entry.status);
        setEpisodesWatched(payload.entry.episodesWatched);
        setScore(payload.entry.score > 0 ? Math.round(payload.entry.score) : 0);
        const initialNotes = payload.entry.notes ?? "";
        setNotes(initialNotes);
        lastSavedNotesRef.current = initialNotes.trim();
        setIsRewatching(Boolean(payload.entry.isRewatching));
        setNumTimesRewatched(payload.entry.numTimesRewatched ?? 0);
        setUserStartDate(payload.entry.userStartDate ?? "");
        setUserFinishDate(payload.entry.userFinishDate ?? "");
        setCustomTags(payload.entry.customTags ?? []);
        const initialFolder = payload.override?.assignedFolder ?? "";
        setAssignedFolder(initialFolder);
        lastSavedFolderRef.current = initialFolder.trim();
        setCustomAliases(payload.override?.customAliases ?? []);
        setEpisodeOffset(payload.override?.episodeOffset ?? 0);
        setIgnorePatterns(payload.override?.ignorePatterns ?? []);
        setAliasDraft("");
        setIgnorePatternDraft("");

        if (payload.entry.malId) {
          setIsLoadingRelated(true);
          void tauriApi
            .getRelatedTitles("anime", payload.entry.malId)
            .then((items) => {
              if (!cancelled) setRelatedTitles(Array.isArray(items) ? items : []);
            })
            .catch(() => {
              if (!cancelled) setRelatedTitles([]);
            })
            .finally(() => {
              if (!cancelled) setIsLoadingRelated(false);
            });
        }

        if (!payload.cachedBannerPath) {
          void tauriApi
            .resolveAnimeBanner(targetAnimeId)
            .then((bannerPath) => {
              if (cancelled || !bannerPath) return;
              setBannerErrored(false);
              setDetail((prev) =>
                prev && prev.entry.id === targetAnimeId
                  ? { ...prev, cachedBannerPath: bannerPath }
                  : prev,
              );
            })
            .catch(() => {
              // Keep blurred cover fallback when lazy banner lookup fails.
            });
        }

        if (!payload.entry.synopsis || !payload.entry.synopsis.trim()) {
          setIsLoadingSynopsis(true);
          void tauriApi
            .resolveAnimeSynopsis(targetAnimeId)
            .then((synopsisText) => {
              if (cancelled || !synopsisText) return;
              setDetail((prev) =>
                prev && prev.entry.id === targetAnimeId
                  ? { ...prev, entry: { ...prev.entry, synopsis: synopsisText } }
                  : prev,
              );
              const existing = useAppStore
                .getState()
                .animeList.find((a) => a.id === targetAnimeId);
              if (existing) {
                upsertAnimeEntry({ ...existing, synopsis: synopsisText });
              }
            })
            .catch(() => {
              // Ignore lazy synopsis lookup failure
            })
            .finally(() => {
              if (!cancelled) setIsLoadingSynopsis(false);
            });
        }

        void tauriApi
          .getSimilarAnime(targetAnimeId, 4)
          .then((recs) => {
            if (cancelled) return;
            setSimilarAnime(Array.isArray(recs) ? recs : []);
          })
          .catch(() => {
            if (cancelled) return;
            setSimilarAnime([]);
          })
          .finally(() => {
            if (!cancelled) {
              setIsLoadingSimilar(false);
            }
          });
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setIsLoadingSimilar(false);
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
      clearPendingTimers();
    };
  }, [selectedAnimeId]);

  const navAnimeIds = useMemo(
    () => visibleAnimeIds ?? animeList.map((a) => a.id),
    [visibleAnimeIds, animeList],
  );
  const currentNavIndex =
    selectedAnimeId !== null ? navAnimeIds.indexOf(selectedAnimeId) : -1;
  const prevAnimeId = currentNavIndex > 0 ? navAnimeIds[currentNavIndex - 1] : null;
  const nextAnimeId =
    currentNavIndex >= 0 && currentNavIndex < navAnimeIds.length - 1
      ? navAnimeIds[currentNavIndex + 1]
      : null;
  const showEntryNav = currentNavIndex >= 0 && navAnimeIds.length > 1;

  useEffect(() => {
    if (selectedAnimeId === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedAnimeId(null);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowLeft" && prevAnimeId !== null) {
        event.preventDefault();
        setSelectedAnimeId(prevAnimeId);
      } else if (event.key === "ArrowRight" && nextAnimeId !== null) {
        event.preventDefault();
        setSelectedAnimeId(nextAnimeId);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedAnimeId, setSelectedAnimeId, prevAnimeId, nextAnimeId]);

  const sortedLocalFiles = useMemo(() => {
    if (!detail) return [];
    return [...detail.localFiles].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [detail]);

  // Refresh open modal override & local files after an external folder drop / scan completes.
  useEffect(() => {
    if (!lastScanReport || selectedAnimeId === null) return;
    let cancelled = false;
    const targetId = selectedAnimeId;
    void tauriApi
      .getAnimeDetail(targetId)
      .then((refreshed) => {
        if (cancelled || useAppStore.getState().selectedAnimeId !== targetId) return;
        setDetail((prev) => ({
          ...refreshed,
          cachedBannerPath: refreshed.cachedBannerPath ?? prev?.cachedBannerPath ?? null,
        }));
        const nextFolder = refreshed.override?.assignedFolder ?? "";
        setAssignedFolder(nextFolder);
        lastSavedFolderRef.current = nextFolder.trim();
        setCustomAliases(refreshed.override?.customAliases ?? []);
        setEpisodeOffset(refreshed.override?.episodeOffset ?? 0);
        setIgnorePatterns(refreshed.override?.ignorePatterns ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lastScanReport, selectedAnimeId]);

  if (selectedAnimeId === null) {
    return null;
  }

  const entry = detail?.entry ?? null;
  const totalCap =
    entry && entry.episodesTotal !== null && entry.episodesTotal > 0
      ? entry.episodesTotal
      : null;

  const clampEpisode = (value: number): number => {
    const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    return totalCap !== null ? Math.min(safe, totalCap) : safe;
  };

  const persistTrackingPatch = async (patch: AnimePatch) => {
    if (!entry) return;
    const targetId = entry.id;
    setTrackingSaveStatus("saving");
    try {
      const updated = await updateAnimeProgress(targetId, patch);
      if (useAppStore.getState().selectedAnimeId !== targetId) return;
      setDetail((prev) => (prev && prev.entry.id === targetId ? { ...prev, entry: updated } : prev));
      if (patch.status !== undefined || patch.episodesWatched !== undefined || patch.isRewatching !== undefined) {
        setStatus(updated.status);
        setEpisodesWatched(updated.episodesWatched);
        setIsRewatching(Boolean(updated.isRewatching));
        setNumTimesRewatched(updated.numTimesRewatched ?? 0);
        setUserStartDate(updated.userStartDate ?? "");
        setUserFinishDate(updated.userFinishDate ?? "");
      }
      if (patch.userStartDate !== undefined) {
        setUserStartDate(updated.userStartDate ?? "");
      }
      if (patch.userFinishDate !== undefined) {
        setUserFinishDate(updated.userFinishDate ?? "");
      }
      if (patch.score !== undefined) {
        setScore(updated.score > 0 ? Math.round(updated.score) : 0);
      }
      if (patch.notes !== undefined) {
        lastSavedNotesRef.current = (updated.notes ?? "").trim();
      }
      if (patch.customTags !== undefined) {
        setCustomTags(updated.customTags ?? []);
      }
      setTrackingSaveStatus("saved");
      if (trackingSavedTimerRef.current !== null) {
        window.clearTimeout(trackingSavedTimerRef.current);
      }
      trackingSavedTimerRef.current = window.setTimeout(() => {
        trackingSavedTimerRef.current = null;
        setTrackingSaveStatus("idle");
      }, 1500);
    } catch (err) {
      if (useAppStore.getState().selectedAnimeId === targetId) {
        setTrackingSaveStatus("idle");
      }
      addToast({
        title: "Failed to save changes",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleOpenRelated = (rel: RelatedMediaItem) => {
    openRelatedMediaInApp(rel);
  };

  const persistOverrides = async (
    nextFolder: string,
    nextAliases: string[],
    nextOffset: number = episodeOffset,
    nextIgnorePatterns: string[] = ignorePatterns,
  ) => {
    if (!entry) return;
    const targetId = entry.id;
    const trimmedFolder = nextFolder.trim();
    lastSavedFolderRef.current = trimmedFolder;
    setOverrideSaveStatus("saving");
    const cleanOffset = Number.isFinite(nextOffset) ? Math.trunc(nextOffset) : 0;
    const overridePayload: {
      animeId: number;
      assignedFolder: string | null;
      customAliases: string[];
      episodeOffset?: number;
      ignorePatterns?: string[];
    } = {
      animeId: targetId,
      assignedFolder: trimmedFolder ? trimmedFolder : null,
      customAliases: nextAliases,
    };
    if (cleanOffset !== 0 || (detail?.override?.episodeOffset ?? 0) !== 0) {
      overridePayload.episodeOffset = cleanOffset;
    }
    if (
      nextIgnorePatterns.length > 0 ||
      (detail?.override?.ignorePatterns?.length ?? 0) > 0
    ) {
      overridePayload.ignorePatterns = nextIgnorePatterns;
    }

    try {
      await tauriApi.setAnimeOverride(overridePayload);
      if (useAppStore.getState().selectedAnimeId === targetId) {
        try {
          const refreshed = await tauriApi.getAnimeDetail(targetId);
          if (useAppStore.getState().selectedAnimeId === targetId) {
            setDetail((prev) => ({
              ...refreshed,
              cachedBannerPath: refreshed.cachedBannerPath ?? prev?.cachedBannerPath ?? null,
            }));
            upsertAnimeEntry(refreshed.entry);
          }
        } catch {
          if (useAppStore.getState().selectedAnimeId === targetId) {
            setDetail((prev) => (prev ? { ...prev, override: overridePayload } : prev));
          }
        }
        if (useAppStore.getState().selectedAnimeId === targetId) {
          setOverrideSaveStatus("saved");
          if (overrideSavedTimerRef.current !== null) {
            window.clearTimeout(overrideSavedTimerRef.current);
          }
          overrideSavedTimerRef.current = window.setTimeout(() => {
            overrideSavedTimerRef.current = null;
            setOverrideSaveStatus("idle");
          }, 1500);
        }
      }
    } catch (err) {
      if (useAppStore.getState().selectedAnimeId === targetId) {
        setOverrideSaveStatus("idle");
      }
      addToast({
        title: "Failed to save overrides",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  };

  const handleAddAlias = () => {
    const trimmed = aliasDraft.trim();
    if (!trimmed) return;
    const exists = customAliases.some((a) => a.toLowerCase() === trimmed.toLowerCase());
    if (!exists) {
      const nextAliases = [...customAliases, trimmed];
      setCustomAliases(nextAliases);
      if (folderDebounceRef.current !== null) {
        window.clearTimeout(folderDebounceRef.current);
        folderDebounceRef.current = null;
      }
      void persistOverrides(assignedFolder, nextAliases);
    }
    setAliasDraft("");
  };

  const handleRemoveAlias = (aliasToRemove: string) => {
    const nextAliases = customAliases.filter((a) => a !== aliasToRemove);
    setCustomAliases(nextAliases);
    if (folderDebounceRef.current !== null) {
      window.clearTimeout(folderDebounceRef.current);
      folderDebounceRef.current = null;
    }
    void persistOverrides(assignedFolder, nextAliases);
  };

  const handleBrowseFolder = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Anime Folder",
        defaultPath: assignedFolder.trim() || undefined,
      });
      if (typeof picked === "string" && picked.trim()) {
        setAssignedFolder(picked);
        if (folderDebounceRef.current !== null) {
          window.clearTimeout(folderDebounceRef.current);
          folderDebounceRef.current = null;
        }
        void persistOverrides(picked, customAliases);
      }
    } catch {
      addToast({
        title: "Folder picker unavailable",
        description: "Type or paste the folder path directly into Assigned Folder.",
        variant: "info",
      });
    }
  };

  const handleAddIgnorePattern = () => {
    const trimmed = ignorePatternDraft.trim();
    if (!trimmed) return;
    const exists = ignorePatterns.some((p) => p.toLowerCase() === trimmed.toLowerCase());
    if (!exists) {
      const nextPatterns = [...ignorePatterns, trimmed];
      setIgnorePatterns(nextPatterns);
      void persistOverrides(assignedFolder, customAliases, episodeOffset, nextPatterns);
    }
    setIgnorePatternDraft("");
  };

  const handleRemoveIgnorePattern = (patternToRemove: string) => {
    const nextPatterns = ignorePatterns.filter((p) => p !== patternToRemove);
    setIgnorePatterns(nextPatterns);
    void persistOverrides(assignedFolder, customAliases, episodeOffset, nextPatterns);
  };

  const handleCreateAndAssignFolder = async () => {
    if (!entry || isCreatingFolder) return;
    setIsCreatingFolder(true);
    try {
      const created = await tauriApi.createAndAssignAnimeFolder(entry.id);
      const nextFolder = created.assignedFolder ?? "";
      setAssignedFolder(nextFolder);
      lastSavedFolderRef.current = nextFolder.trim();
      setDetail((prev) => (prev ? { ...prev, override: created } : prev));
      addToast({
        title: "Created & assigned folder",
        description: nextFolder,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Could not create folder",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handlePlayFile = async (filePath: string) => {
    if (playingFilePath) return;
    setPlayingFilePath(filePath);
    try {
      await tauriApi.playLocalEpisode(filePath);
    } catch (err) {
      addToast({
        title: "Failed to launch media player",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setPlayingFilePath(null);
    }
  };

  const handleFindOnNyaa = () => {
    if (!entry) return;
    openTorrentsSearch(entry.title);
    setSelectedAnimeId(null);
  };

  const handleFindMissingEpisodeOnNyaa = (episode: number) => {
    if (!entry) return;
    openTorrentsSearch(formatEpisodeNyaaQuery(entry.title, episode));
    setSelectedAnimeId(null);
  };

  const missingEpisodes = entry ? findLocalEpisodeGaps(entry.localEpisodes) : [];

  const handleAddSimilar = async (catalogItem: CatalogAnime) => {
    const key = `${catalogItem.service}:${catalogItem.serviceId}`;
    if (addingSimilarKey !== null) return;
    setAddingSimilarKey(key);
    try {
      const saved = await tauriApi.addAnimeToList(catalogItem, "planToWatch");
      upsertAnimeEntry(saved);
      addToast({
        title: `Added ${saved.title}`,
        description: "Saved to Plan to Watch",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: `Failed to add ${catalogItem.title}`,
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAddingSimilarKey(null);
    }
  };

  const seasonLabel = entry ? formatSeasonLabel(entry.season, entry.seasonYear) : null;
  const malUrl = entry?.malId ? `https://myanimelist.net/anime/${entry.malId}` : null;
  const handleOpenMal = () => {
    if (!malUrl) return;
    void tauriApi.openExternalUrl(malUrl).catch(() => {
      window.open(malUrl, "_blank", "noopener,noreferrer");
    });
  };
  const bannerSrc =
    detail?.cachedBannerPath && !bannerErrored
      ? convertFileSrc(detail.cachedBannerPath)
      : null;

  const isDropActive = isDropHoveredGlobal || isLocalDragOver;

  const handleModalDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "link";
    }
    if (!isLocalDragOver) setIsLocalDragOver(true);
  };

  const handleModalDragLeave = (event: React.DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsLocalDragOver(false);
    }
  };

  const handleModalDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsLocalDragOver(false);
    if (selectedAnimeId === null) return;
    const file = event.dataTransfer?.files?.[0] as (File & { path?: string }) | undefined;
    const raw =
      (file?.path && typeof file.path === "string" && file.path.trim() ? file.path : null) ??
      (event.dataTransfer?.getData("text/uri-list") ||
        event.dataTransfer?.getData("text/plain") ||
        "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0 && !line.startsWith("#")) ??
      null;
    if (!raw) return;
    const targetId = selectedAnimeId;
    await assignAnimeFolderFromDrop(targetId, raw);
    if (useAppStore.getState().selectedAnimeId !== targetId) return;
    try {
      const refreshed = await tauriApi.getAnimeDetail(targetId);
      if (useAppStore.getState().selectedAnimeId === targetId) {
        setDetail((prev) => ({
          ...refreshed,
          cachedBannerPath: refreshed.cachedBannerPath ?? prev?.cachedBannerPath ?? null,
        }));
        const nextFolder = refreshed.override?.assignedFolder ?? "";
        setAssignedFolder(nextFolder);
        lastSavedFolderRef.current = nextFolder.trim();
        setCustomAliases(refreshed.override?.customAliases ?? []);
        setEpisodeOffset(refreshed.override?.episodeOffset ?? 0);
        setIgnorePatterns(refreshed.override?.ignorePatterns ?? []);
      }
    } catch {
      // Ignore refresh error after drop
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={entry ? entry.title : "Anime details"}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSelectedAnimeId(null);
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04090D]/80 p-4 backdrop-blur-[2px]"
    >
      <div
        data-anime-drop-id={selectedAnimeId}
        onDragOver={handleModalDragOver}
        onDragLeave={handleModalDragLeave}
        onDrop={(e) => void handleModalDrop(e)}
        className={`mineral-panel relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden shadow-[0_22px_58px_rgba(2,7,11,0.82)] ${
          isDropActive ? "ring-2 ring-[#67D0E4]" : ""
        }`}
      >
        {isDropActive && (
          <div
            data-testid="modal-drop-overlay"
            className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-[#091922]/80 backdrop-blur-[2px]"
          >
            <span className="mineral-clasp border border-[#67D0E4]/70 bg-[#12323D] px-4 py-2 font-display text-sm font-semibold text-[#A5F0FF]">
              Drop folder to assign &amp; rescan
            </span>
          </div>
        )}
        <div className="absolute top-4 right-4 z-30 flex items-center gap-1.5">
          {showEntryNav && (
            <>
              <span
                data-testid="anime-modal-nav-position"
                className="mineral-clasp border border-[#76C6D8]/20 bg-[#0A1014]/88 px-2 py-1 font-mono text-[11px] tabular-nums text-[#9BB0BE]"
              >
                {currentNavIndex + 1} / {navAnimeIds.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (prevAnimeId !== null) setSelectedAnimeId(prevAnimeId);
                }}
                disabled={prevAnimeId === null}
                aria-label="Previous anime"
                title="Previous entry (←)"
                className="gem-btn gem-btn-sm h-8 w-8 text-[#9BB0BE] hover:text-[#EDF4F7] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronLeft strokeWidth={1.75} className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (nextAnimeId !== null) setSelectedAnimeId(nextAnimeId);
                }}
                disabled={nextAnimeId === null}
                aria-label="Next anime"
                title="Next entry (→)"
                className="gem-btn gem-btn-sm h-8 w-8 text-[#9BB0BE] hover:text-[#EDF4F7] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronRight strokeWidth={1.75} className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setSelectedAnimeId(null)}
            aria-label="Close modal"
            className="gem-btn gem-btn-sm h-8 w-8 text-[#9BB0BE] hover:text-[#EDF4F7]"
          >
            <X strokeWidth={1.5} className="h-4 w-4" />
          </button>
        </div>

        {isLoading && !entry ? (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 p-8 text-sm text-[#9BB0BE]">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#38A3B8] border-t-transparent" />
            <span>Loading details</span>
          </div>
        ) : loadError && !entry ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="text-sm font-medium text-[#FCA5A9]">{loadError}</p>
            <button
              type="button"
              onClick={() => setSelectedAnimeId(null)}
              className="gem-btn h-9 px-4 text-xs"
            >
              Close
            </button>
          </div>
        ) : entry ? (
          <div className="flex-1 overflow-y-auto">
            <div className="relative min-h-[192px] overflow-hidden border-b border-[#76C6D8]/[0.14] bg-[#0A1014]">
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                {bannerSrc ? (
                  <img
                    data-testid="detail-banner-image"
                    src={bannerSrc}
                    alt=""
                    onError={() => setBannerErrored(true)}
                    className="h-full w-full object-cover opacity-40"
                  />
                ) : (
                  <ReliablePoster
                    coverUrl={entry.coverUrl}
                    title={entry.title}
                    className="h-full w-full scale-105 opacity-25 blur-xl"
                  />
                )}
              </div>

              <div className="absolute inset-0 bg-gradient-to-t from-[#121C24] via-[#121C24]/78 to-[#0A1014]/45" />

              <div className="relative flex flex-col gap-5 p-6 sm:flex-row sm:items-end">
                {malUrl ? (
                  <button
                    type="button"
                    onClick={handleOpenMal}
                    title="Click to open in MyAnimeList"
                    aria-label={`Open ${entry.title} on MyAnimeList`}
                    className="group flex shrink-0 flex-col items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/70"
                  >
                    <div className="h-44 w-28 overflow-hidden rounded border border-[#76C6D8]/24 bg-[#0A1014] transition-colors duration-150 group-hover:border-[#5CC2D6]/75 sm:h-48 sm:w-32">
                      <ReliablePoster
                        coverUrl={entry.coverUrl}
                        title={entry.title}
                        className="h-full w-full"
                      />
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#758D9D] transition-colors duration-150 group-hover:text-[#67D0E4]">
                      <ExternalLink strokeWidth={1.5} className="h-3 w-3" />
                      <span>Click to open in MyAnimeList</span>
                    </span>
                  </button>
                ) : (
                  <div className="h-44 w-28 shrink-0 overflow-hidden rounded border border-[#76C6D8]/24 bg-[#0A1014] sm:h-48 sm:w-32">
                    <ReliablePoster
                      coverUrl={entry.coverUrl}
                      title={entry.title}
                      className="h-full w-full"
                    />
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 pr-10">
                    <span
                      className={`mineral-clasp border px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASSES[entry.status]}`}
                    >
                      {ANIME_STATUS_LABELS[entry.status]}
                    </span>
                    {entry.airingStatus && (
                      <span
                        className={`mineral-clasp border px-2 py-0.5 text-xs font-medium ${AIRING_BADGE_CLASSES[entry.airingStatus]}`}
                      >
                        {AIRING_STATUS_LABELS[entry.airingStatus]}
                      </span>
                    )}
                    <span className="mineral-clasp border border-[#76C6D8]/16 bg-[#142029] px-2 py-0.5 text-xs text-[#9BB0BE]">
                      {SERVICE_LABELS[entry.service]}
                    </span>
                    {seasonLabel && (
                      <span className="text-xs text-[#9BB0BE]">{seasonLabel}</span>
                    )}
                    {entry.studio && (
                      <span className="text-xs text-[#758D9D]">· {entry.studio}</span>
                    )}
                  </div>

                  {(() => {
                    const airedRange = formatMalDateRange(entry.startDate, entry.endDate, {
                      isSingleRelease:
                        entry.airingStatus === "finishedAiring" && entry.episodesTotal === 1,
                    });
                    return airedRange ? (
                      <p
                        data-testid="detail-airing-dates"
                        className="text-xs text-[#9BB0BE]"
                      >
                        <span className="text-[#758D9D]">Aired:</span>{" "}
                        <span className="font-mono tabular-nums text-[#D4E4EC]">
                          {airedRange}
                        </span>
                      </p>
                    ) : null;
                  })()}

                  {entry.airingStatus === "currentlyAiring" && (() => {
                    const finale = estimateAiringFinale(entry);
                    return (
                      <p
                        data-testid="detail-airing-finale"
                        className="font-mono text-xs tabular-nums text-[#72E3AD]"
                      >
                        {finale
                          ? [
                              finale.episodesReleased !== null
                                ? `Ep ${finale.episodesReleased}${entry.episodesTotal ? `/${entry.episodesTotal}` : ""} aired`
                                : null,
                              `${finale.isEstimated ? "Est. finale" : "Finale"}: ${finale.formattedLong}`,
                              formatFinaleCountdown(finale, "short"),
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : "Est. finale: Unknown"}
                      </p>
                    );
                  })()}

                  <div className="flex items-start gap-2 pr-6">
                    <h2 className="font-display min-w-0 text-2xl font-semibold leading-tight text-[#EDF4F7]">
                      {entry.title}
                    </h2>
                    <CopyTitleButton title={entry.title} className="mt-0.5" />
                    {entry.meanScore != null && entry.meanScore > 0 && (
                      <span
                        data-testid="detail-mean-score"
                        title={`MAL score: ${entry.meanScore.toFixed(2)}`}
                        className={`mineral-clasp ml-auto inline-flex shrink-0 items-center gap-1.5 bg-[#0A1014]/92 px-2.5 py-1 font-mono text-sm font-semibold tabular-nums ${getScoreColorClass(entry.meanScore, 2)}`}
                      >
                        <ScoreIcon score={entry.meanScore} decimals={2} className="h-4 w-4 shrink-0" />
                        <span>{entry.meanScore.toFixed(2)}</span>
                      </span>
                    )}
                  </div>

                  {(entry.titleEnglish || entry.titleNative) && (
                    <p className="text-xs text-[#9BB0BE]">
                      {[
                        entry.titleEnglish && entry.titleEnglish !== entry.title
                          ? entry.titleEnglish
                          : null,
                        entry.titleNative,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}

                  {entry.genres.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {entry.genres.map((genre) => (
                        <span
                          key={genre}
                          className="mineral-clasp border border-[#76C6D8]/16 bg-[#0B1217]/90 px-2 py-0.5 text-xs text-[#9BB0BE]"
                        >
                          {genre}
                        </span>
                      ))}
                    </div>
                  )}

                  {entry.synopsis ? (
                    <p
                      data-testid="detail-synopsis"
                      className="pt-2 whitespace-pre-line text-xs leading-relaxed text-[#9BB0BE]"
                    >
                      {entry.synopsis
                        .replace(/<br\s*\/?>/gi, "\n")
                        .replace(/<[^>]+>/g, "")
                        .replace(/\n{3,}/g, "\n\n")
                        .trim()}
                    </p>
                  ) : isLoadingSynopsis ? (
                    <p className="pt-2 text-xs text-[#758D9D]">Loading description...</p>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="space-y-6 p-6">
              <section className="mineral-well space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">Tracking &amp; Progress</h3>
                    <span
                      className={`mineral-clasp inline-flex items-center gap-1.5 border border-[#76C6D8]/22 bg-[#142029] px-2.5 py-1 font-mono text-sm font-semibold tabular-nums ${getScoreColorClass(score)}`}
                    >
                      <ScoreIcon score={score} className="h-5 w-5" />
                      <span>{score > 0 ? String(Math.round(score)) : "Unscored"}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono text-[11px] ${
                        trackingSaveStatus === "saved"
                          ? "text-[#72E3AD]"
                          : trackingSaveStatus === "saving"
                            ? "text-[#67D0E4]"
                            : "text-[#758D9D]"
                      }`}
                    >
                      {trackingSaveStatus === "saving"
                        ? "Saving..."
                        : trackingSaveStatus === "saved"
                          ? "Saved"
                          : "Auto-saves"}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-[#9BB0BE]">
                      {episodesWatched} / {entry.episodesTotal ?? "?"} episodes
                    </span>
                    {(() => {
                      const remaining = formatRemainingWatchTime(
                        episodesWatched,
                        entry.episodesTotal,
                      );
                      return remaining ? (
                        <span
                          data-testid="detail-remaining-watch-time"
                          title="Estimated remaining watch time (~24 min/ep)"
                          className="mineral-clasp border border-[#76C6D8]/20 bg-[#0B1217]/85 px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#8EA6B5]"
                        >
                          {remaining}
                        </span>
                      ) : null;
                    })()}
                  </div>
                </div>

                <DualProgressBar
                  watched={episodesWatched}
                  total={entry.episodesTotal}
                  localEpisodes={entry.localEpisodes}
                />

                {missingEpisodes.length > 0 && (
                  <div
                    data-testid="detail-missing-episodes"
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#D9A14A]/30 bg-[#362814]/45 px-3 py-2 text-xs text-[#ECC06D]"
                  >
                    <div className="flex items-center gap-2">
                      <AlertTriangle strokeWidth={1.75} className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Missing local{" "}
                        {missingEpisodes.length === 1 ? "episode" : "episodes"}:{" "}
                        <span className="font-mono font-semibold tabular-nums">
                          {missingEpisodes
                            .slice(0, 6)
                            .map((ep) => `Ep ${ep}`)
                            .join(", ")}
                          {missingEpisodes.length > 6
                            ? ` (+${missingEpisodes.length - 6} more)`
                            : ""}
                        </span>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {missingEpisodes.slice(0, 3).map((ep) => (
                        <button
                          key={ep}
                          type="button"
                          onClick={() => handleFindMissingEpisodeOnNyaa(ep)}
                          className="gem-btn gem-btn-amber gem-btn-sm h-7 gap-1 px-2.5 text-xs"
                        >
                          <Download strokeWidth={1.5} className="h-3 w-3" />
                          <span>Grab Ep {ep}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <label className="block space-y-2">
                    <span className="text-xs text-[#758D9D]">Status</span>
                    <select
                      aria-label="Status"
                      value={status}
                      onChange={(e) => {
                        const nextStatus = e.target.value as AnimeStatus;
                        setStatus(nextStatus);
                        void persistTrackingPatch({ status: nextStatus });
                      }}
                      className="mineral-input h-9 w-full px-3 text-sm"
                    >
                      {(Object.keys(ANIME_STATUS_LABELS) as AnimeStatus[]).map((key) => (
                        <option key={key} value={key}>
                          {ANIME_STATUS_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-2">
                    <label
                      htmlFor="detail-episodes-watched"
                      className="block text-xs text-[#758D9D]"
                    >
                      Episodes Watched
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = clampEpisode(episodesWatched - 1);
                          setEpisodesWatched(next);
                          void persistTrackingPatch({ episodesWatched: next });
                        }}
                        className="gem-btn gem-btn-sapphire gem-btn-sm h-9 px-3 font-mono text-xs"
                      >
                        -1
                      </button>
                      <input
                        id="detail-episodes-watched"
                        aria-label="Episodes Watched"
                        type="number"
                        min={0}
                        max={totalCap ?? undefined}
                        value={episodesWatched}
                        onChange={(e) => {
                          const next = clampEpisode(Number(e.target.value));
                          setEpisodesWatched(next);
                          void persistTrackingPatch({ episodesWatched: next });
                        }}
                        className="mineral-input h-9 w-full px-3 text-center font-mono text-sm tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = clampEpisode(episodesWatched + 1);
                          setEpisodesWatched(next);
                          void persistTrackingPatch({ episodesWatched: next });
                        }}
                        className="gem-btn gem-btn-beryl gem-btn-sm h-9 px-3 font-mono text-xs"
                      >
                        +1
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="flex items-center gap-1.5 text-xs text-[#758D9D]">
                      <ScoreIcon score={score} className="h-4 w-4" />
                      <span>Score</span>
                    </span>
                    <ScoreSelect
                      value={score}
                      onChange={(nextScore) => {
                        setScore(nextScore);
                        void persistTrackingPatch({ score: nextScore });
                      }}
                      ariaLabel="Score"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5">
                    <span className="text-xs text-[#758D9D]">Start Date</span>
                    <input
                      type="date"
                      aria-label="Start Date"
                      value={userStartDate}
                      onChange={(e) => {
                        const next = e.target.value;
                        setUserStartDate(next);
                        void persistTrackingPatch({ userStartDate: next });
                      }}
                      className="mineral-input h-9 w-full px-3 font-mono text-xs text-[#EDF4F7]"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs text-[#758D9D]">Finish Date</span>
                    <input
                      type="date"
                      aria-label="Finish Date"
                      value={userFinishDate}
                      onChange={(e) => {
                        const next = e.target.value;
                        setUserFinishDate(next);
                        void persistTrackingPatch({ userFinishDate: next });
                      }}
                      className="mineral-input h-9 w-full px-3 font-mono text-xs text-[#EDF4F7]"
                    />
                  </label>
                </div>

                <div className="mineral-panel flex flex-wrap items-center justify-between gap-4 px-3.5 py-2.5">
                  <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#EDF4F7]">
                    <input
                      type="checkbox"
                      aria-label="Rewatching"
                      checked={isRewatching}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setIsRewatching(checked);
                        void persistTrackingPatch({ isRewatching: checked });
                      }}
                      className="h-4 w-4 rounded border border-[#76C6D8]/30 bg-[#0B1217] accent-[#38A3B8]"
                    />
                    <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
                    <span>Rewatching</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="detail-times-rewatched"
                      className="text-xs text-[#758D9D]"
                    >
                      Times Rewatched
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const next = Math.max(0, numTimesRewatched - 1);
                        setNumTimesRewatched(next);
                        void persistTrackingPatch({ numTimesRewatched: next });
                      }}
                      aria-label="Decrease times rewatched"
                      className="gem-btn gem-btn-sapphire gem-btn-sm h-7 px-2 font-mono text-xs"
                    >
                      -1
                    </button>
                    <input
                      id="detail-times-rewatched"
                      aria-label="Times Rewatched"
                      type="number"
                      min={0}
                      value={numTimesRewatched}
                      onChange={(e) => {
                        const next = Math.max(0, Math.floor(Number(e.target.value) || 0));
                        setNumTimesRewatched(next);
                        void persistTrackingPatch({ numTimesRewatched: next });
                      }}
                      className="mineral-input h-7 w-16 px-2 text-center font-mono text-xs tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = numTimesRewatched + 1;
                        setNumTimesRewatched(next);
                        void persistTrackingPatch({ numTimesRewatched: next });
                      }}
                      aria-label="Increase times rewatched"
                      className="gem-btn gem-btn-beryl gem-btn-sm h-7 px-2 font-mono text-xs"
                    >
                      +1
                    </button>
                  </div>
                </div>

                <label className="block space-y-2">
                  <span className="text-xs text-[#758D9D]">Notes</span>
                  <textarea
                    aria-label="Notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => {
                      const nextNotes = e.target.value;
                      setNotes(nextNotes);
                      if (notesDebounceRef.current !== null) {
                        window.clearTimeout(notesDebounceRef.current);
                      }
                      notesDebounceRef.current = window.setTimeout(() => {
                        notesDebounceRef.current = null;
                        const trimmed = nextNotes.trim();
                        if (trimmed !== lastSavedNotesRef.current) {
                          void persistTrackingPatch({ notes: trimmed });
                        }
                      }, 450);
                    }}
                    onBlur={() => {
                      if (notesDebounceRef.current !== null) {
                        window.clearTimeout(notesDebounceRef.current);
                        notesDebounceRef.current = null;
                      }
                      const trimmed = notes.trim();
                      if (trimmed !== lastSavedNotesRef.current) {
                        void persistTrackingPatch({ notes: trimmed });
                      }
                    }}
                    placeholder="Personal notes, watch order, or audio track preference"
                    className="mineral-input w-full px-3 py-2 text-sm"
                  />
                </label>

                <CustomTagEditor
                  tags={customTags}
                  suggestions={[
                    ...ANIME_TAG_SUGGESTIONS,
                    ...animeList.flatMap((a) => a.customTags ?? []),
                  ]}
                  ariaLabelPrefix="Anime custom tags"
                  onChange={(nextTags) => {
                    setCustomTags(nextTags);
                    void persistTrackingPatch({ customTags: nextTags });
                  }}
                />
              </section>

              {entry.malId && (
                <RelatedEntriesSection
                  items={relatedTitles}
                  isLoading={isLoadingRelated}
                  animeList={animeList}
                  mangaList={mangaList}
                  onSelect={handleOpenRelated}
                />
              )}

              {entry.malId && <AnimeCharactersSection malId={entry.malId} />}

              <EntityHistorySection
                mediaType="anime"
                animeId={entry.id}
                title={entry.title}
                userStartDate={entry.userStartDate}
                userFinishDate={entry.userFinishDate}
                rewatchCount={entry.numTimesRewatched ?? 0}
              />

              <section className="mineral-well">
                <div className="flex w-full items-center justify-between gap-3 p-5">
                  <button
                    type="button"
                    aria-expanded={showOverrides}
                    onClick={() => setShowOverrides((prev) => !prev)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left transition-colors duration-150 hover:opacity-90"
                  >
                    <div>
                      <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">
                        Manual Matching Overrides
                      </h3>
                      <p className="mt-0.5 text-xs text-[#758D9D]">
                        Pin a local folder, episode offset, ignore patterns, or custom title aliases
                      </p>
                    </div>
                    {showOverrides ? (
                      <ChevronDown strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#758D9D]" />
                    ) : (
                      <ChevronRight strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#758D9D]" />
                    )}
                  </button>
                  {!assignedFolder.trim() && (
                    <button
                      type="button"
                      data-testid="create-assign-folder-btn"
                      onClick={() => void handleCreateAndAssignFolder()}
                      disabled={isCreatingFolder}
                      className="gem-btn gem-btn-beryl gem-btn-sm shrink-0 gap-1.5 px-2.5 text-xs"
                    >
                      <FolderPlus strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>{isCreatingFolder ? "Creating..." : "Create & assign folder"}</span>
                    </button>
                  )}
                </div>

                {showOverrides && (
                <div className="space-y-4 border-t border-[#76C6D8]/[0.12] p-5">

                <div className="space-y-2">
                  <label
                    htmlFor="detail-assigned-folder"
                    className="block text-xs text-[#758D9D]"
                  >
                    Assigned Folder
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="detail-assigned-folder"
                      aria-label="Assigned Folder"
                      type="text"
                      value={assignedFolder}
                      onChange={(e) => {
                        const nextFolder = e.target.value;
                        setAssignedFolder(nextFolder);
                        if (folderDebounceRef.current !== null) {
                          window.clearTimeout(folderDebounceRef.current);
                        }
                        folderDebounceRef.current = window.setTimeout(() => {
                          folderDebounceRef.current = null;
                          if (nextFolder.trim() !== lastSavedFolderRef.current) {
                            void persistOverrides(nextFolder, customAliases);
                          }
                        }, 450);
                      }}
                      onBlur={() => {
                        if (folderDebounceRef.current !== null) {
                          window.clearTimeout(folderDebounceRef.current);
                          folderDebounceRef.current = null;
                        }
                        if (assignedFolder.trim() !== lastSavedFolderRef.current) {
                          void persistOverrides(assignedFolder, customAliases);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (folderDebounceRef.current !== null) {
                            window.clearTimeout(folderDebounceRef.current);
                            folderDebounceRef.current = null;
                          }
                          void persistOverrides(assignedFolder, customAliases);
                        }
                      }}
                      placeholder="D:\Anime\Sousou no Frieren"
                      className="mineral-input h-9 min-w-[200px] flex-1 px-3 font-mono text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => void handleBrowseFolder()}
                      className="gem-btn h-9 gap-2 px-3 text-xs"
                    >
                      <FolderOpen strokeWidth={1.5} className="h-4 w-4 text-[#9BB0BE]" />
                      Browse...
                    </button>
                    {!assignedFolder.trim() && (
                      <button
                        type="button"
                        onClick={() => void handleCreateAndAssignFolder()}
                        disabled={isCreatingFolder}
                        className="gem-btn gem-btn-beryl h-9 gap-1.5 px-3 text-xs"
                      >
                        <FolderPlus strokeWidth={1.5} className="h-4 w-4" />
                        <span>{isCreatingFolder ? "Creating..." : "Create & assign"}</span>
                      </button>
                    )}
                    {assignedFolder && (
                      <button
                        type="button"
                        onClick={() => {
                          setAssignedFolder("");
                          if (folderDebounceRef.current !== null) {
                            window.clearTimeout(folderDebounceRef.current);
                            folderDebounceRef.current = null;
                          }
                          void persistOverrides("", customAliases);
                        }}
                        className="gem-btn h-9 px-3 text-xs"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="detail-custom-alias"
                    className="block text-xs text-[#758D9D]"
                  >
                    Custom Title Aliases
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="detail-custom-alias"
                      aria-label="Custom Title Alias"
                      type="text"
                      value={aliasDraft}
                      onChange={(e) => setAliasDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddAlias();
                        }
                      }}
                      placeholder="Add alternate title or fansub name"
                      className="mineral-input h-9 flex-1 px-3 text-sm"
                    />
                    <button
                      type="button"
                      onClick={handleAddAlias}
                      className="gem-btn h-9 gap-1.5 px-3 text-xs"
                    >
                      <Plus strokeWidth={1.5} className="h-4 w-4 text-[#9BB0BE]" />
                      Add
                    </button>
                  </div>

                  {customAliases.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {customAliases.map((alias) => (
                        <span
                          key={alias}
                          className="mineral-clasp inline-flex items-center gap-1.5 border border-[#7289DA]/35 bg-[#1F2849] px-2 py-1 text-xs text-[#B7C7FA]"
                        >
                          <span>{alias}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveAlias(alias)}
                            aria-label={`Remove alias ${alias}`}
                            className="rounded p-0.5 text-[#B7C7FA]/80 transition-colors duration-150 hover:bg-[#7289DA]/25 hover:text-[#EDF4F7]"
                          >
                            <X strokeWidth={1.5} className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label
                      htmlFor="detail-episode-offset"
                      className="block text-xs text-[#758D9D]"
                    >
                      Episode Number Offset
                    </label>
                    <input
                      id="detail-episode-offset"
                      aria-label="Episode Number Offset"
                      type="number"
                      value={episodeOffset}
                      onChange={(e) => {
                        const parsed = Number.parseInt(e.target.value, 10);
                        const nextOffset = Number.isFinite(parsed) ? parsed : 0;
                        setEpisodeOffset(nextOffset);
                        void persistOverrides(assignedFolder, customAliases, nextOffset, ignorePatterns);
                      }}
                      className="mineral-input h-9 w-32 px-3 font-mono text-sm tabular-nums"
                    />
                    <p className="text-[11px] text-[#758D9D]">
                      Added to parsed file episodes (e.g. -12 maps Ep 13 → Ep 1).
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="detail-ignore-pattern"
                      className="block text-xs text-[#758D9D]"
                    >
                      Per-Show Ignore Filename Patterns
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="detail-ignore-pattern"
                        aria-label="Per-Show Ignore Filename Pattern"
                        type="text"
                        value={ignorePatternDraft}
                        onChange={(e) => setIgnorePatternDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddIgnorePattern();
                          }
                        }}
                        placeholder="e.g. NCOP, Recap, SP"
                        className="mineral-input h-9 flex-1 px-3 text-sm"
                      />
                      <button
                        type="button"
                        aria-label="Add ignore pattern"
                        onClick={handleAddIgnorePattern}
                        className="gem-btn h-9 gap-1 px-3 text-xs"
                      >
                        <Plus strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
                        Add pattern
                      </button>
                    </div>
                    {ignorePatterns.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {ignorePatterns.map((pat) => (
                          <span
                            key={pat}
                            className="mineral-clasp inline-flex items-center gap-1 border border-[#D9A14A]/35 bg-[#362814] px-2 py-0.5 font-mono text-xs text-[#ECC06D]"
                          >
                            <span>{pat}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveIgnorePattern(pat)}
                              aria-label={`Remove ignore pattern ${pat}`}
                              className="rounded p-0.5 text-[#ECC06D]/80 hover:text-[#EDF4F7]"
                            >
                              <X strokeWidth={1.5} className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end">
                  <span
                    className={`font-mono text-[11px] ${
                      overrideSaveStatus === "saved"
                        ? "text-[#72E3AD]"
                        : overrideSaveStatus === "saving"
                          ? "text-[#67D0E4]"
                          : "text-[#758D9D]"
                    }`}
                  >
                    {overrideSaveStatus === "saving"
                      ? "Saving overrides..."
                      : overrideSaveStatus === "saved"
                        ? "Overrides saved"
                        : "Overrides auto-save"}
                  </span>
                </div>
                </div>
                )}
              </section>

              <section className="mineral-well">
                <div className="flex flex-wrap items-center justify-between gap-2 p-5">
                  <button
                    type="button"
                    aria-expanded={showLocalEpisodes}
                    onClick={() => setShowLocalEpisodes((prev) => !prev)}
                    className="flex flex-1 items-center gap-2 text-left"
                  >
                    {showLocalEpisodes ? (
                      <ChevronDown strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#758D9D]" />
                    ) : (
                      <ChevronRight strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#758D9D]" />
                    )}
                    <HardDrive strokeWidth={1.5} className="h-4 w-4 text-[#758D9D]" />
                    <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">
                      Local Episodes ({sortedLocalFiles.length})
                    </h3>
                  </button>

                  <button
                    type="button"
                    onClick={handleFindOnNyaa}
                    className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
                  >
                    <Download strokeWidth={1.5} className="h-3.5 w-3.5 text-[#9BB0BE]" />
                    Find on Nyaa
                  </button>
                </div>

                {showLocalEpisodes && (
                <div className="border-t border-[#76C6D8]/[0.12] p-5">

                {sortedLocalFiles.length === 0 ? (
                  <p className="text-xs text-[#758D9D]">
                    No local episode files matched yet. Assign a folder above or configure library
                    folders in Settings.
                  </p>
                ) : (
                  <ul className="mineral-panel divide-y divide-[#76C6D8]/[0.1] overflow-hidden">
                    {sortedLocalFiles.map((file) => (
                      <li
                        key={`${file.episodeNumber}-${file.filePath}`}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="mineral-clasp shrink-0 border border-[#7289DA]/35 bg-[#1F2849] px-2 py-0.5 font-mono font-medium tabular-nums text-[#B7C7FA]">
                            Ep {file.episodeNumber}
                          </span>
                          <span
                            className="truncate font-medium text-[#EDF4F7]"
                            title={file.filePath}
                          >
                            {extractFilename(file.filePath)}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          <span className="font-mono tabular-nums text-[#758D9D]">
                            {formatFileSize(file.fileSize)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handlePlayFile(file.filePath)}
                            disabled={playingFilePath === file.filePath}
                            className="gem-btn gem-btn-emerald gem-btn-sm h-7 gap-1.5 px-2.5 text-xs"
                          >
                            <Play strokeWidth={1.5} className="h-3.5 w-3.5 fill-current" />
                            Play
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                </div>
                )}
              </section>

              <section
                aria-label="Similar by theme and synopsis"
                className="mineral-well space-y-3 p-5"
              >
                <div className="flex items-center gap-2">
                  <Sparkles strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
                  <h3 className="font-display text-sm font-semibold text-[#EDF4F7]">
                    Similar by theme &amp; synopsis
                  </h3>
                </div>

                {isLoadingSimilar ? (
                  <p className="text-xs text-[#758D9D]">Finding similar titles...</p>
                ) : similarAnime.length === 0 ? (
                  <p className="text-xs text-[#758D9D]">
                    No close theme matches available right now.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {similarAnime.map((rec) => {
                      const key = `${rec.anime.service}:${rec.anime.serviceId}`;
                      const existing = animeList.find(
                        (a) =>
                          (a.service === rec.anime.service &&
                            a.serviceId === rec.anime.serviceId) ||
                          (rec.anime.malId !== null && a.malId === rec.anime.malId),
                      );
                      return (
                        <div
                          key={key}
                          className="mineral-slab flex gap-3 p-2.5"
                        >
                          <div className="h-20 w-14 shrink-0 overflow-hidden rounded border border-[#76C6D8]/18 bg-[#0A1014]">
                            <ReliablePoster
                              coverUrl={rec.anime.coverUrl}
                              title={rec.anime.title}
                              className="h-full w-full"
                            />
                          </div>
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs font-medium tabular-nums text-[#67D0E4]">
                                {rec.matchPercent}% match
                              </span>
                              {rec.anime.score !== null && rec.anime.score > 0 && (
                                <span
                                  className={`inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums ${getScoreColorClass(rec.anime.score)}`}
                                >
                                  <ScoreIcon score={rec.anime.score} className="h-3.5 w-3.5" />
                                  {rec.anime.score.toFixed(1)}
                                </span>
                              )}
                            </div>
                            <p className="font-display line-clamp-1 text-xs font-semibold text-[#EDF4F7]">
                              {rec.anime.title}
                            </p>
                            {rec.reasons.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {rec.reasons.slice(0, 3).map((reason) => (
                                  <span
                                    key={reason}
                                    className="mineral-clasp border border-[#7289DA]/35 bg-[#1F2849] px-1.5 py-0.5 text-[11px] text-[#B7C7FA]"
                                  >
                                    {reason}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="mt-auto pt-1">
                              {existing ? (
                                <button
                                  type="button"
                                  onClick={() => setSelectedAnimeId(existing.id)}
                                  className="gem-btn gem-btn-sapphire gem-btn-sm h-7 gap-1 px-2 text-xs"
                                >
                                  <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                                  <span>In List</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleAddSimilar(rec.anime)}
                                  disabled={addingSimilarKey !== null}
                                  className="gem-btn gem-btn-beryl gem-btn-sm h-7 gap-1 px-2 text-xs"
                                >
                                  <span>
                                    {addingSimilarKey === key ? "Adding" : "+ Plan to Watch"}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
