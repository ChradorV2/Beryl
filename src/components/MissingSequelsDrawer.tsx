import { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { tauriApi } from "../lib/tauri";
import type { CatalogAnime, MissingSequelItem } from "../lib/types";
import { useAppStore } from "../store/appStore";
import { ReliablePoster } from "./ReliablePoster";

interface MissingSequelsDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function MissingSequelsDrawer({ open, onClose }: MissingSequelsDrawerProps) {
  const activeService = useAppStore((s) => s.settings?.activeService ?? "myAnimeList");
  const upsertAnimeEntry = useAppStore((s) => s.upsertAnimeEntry);
  const addToast = useAppStore((s) => s.addToast);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<MissingSequelItem[] | null>(null);
  const [addingIds, setAddingIds] = useState<Set<number>>(new Set());
  const [addedIds, setAddedIds] = useState<Set<number>>(new Set());

  const runAudit = async () => {
    setLoading(true);
    setError(null);
    try {
      const results = await tauriApi.auditMissingSequels();
      setItems(results);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && items === null && !loading) {
      void runAudit();
    }
  }, [open]);

  if (!open) return null;

  const handleAddSequel = async (item: MissingSequelItem) => {
    if (addingIds.has(item.sequelMalId) || addedIds.has(item.sequelMalId)) return;
    setAddingIds((prev) => new Set(prev).add(item.sequelMalId));
    try {
      const catalogItem: CatalogAnime = {
        service: activeService,
        serviceId: String(item.sequelMalId),
        malId: item.sequelMalId,
        title: item.sequelTitle,
        titleEnglish: null,
        synopsis: null,
        episodesTotal: null,
        score: null,
        genres: [],
        studio: null,
        season: null,
        seasonYear: null,
        coverUrl: item.coverUrl,
        bannerUrl: null,
        mediaType: item.format,
      };
      const created = await tauriApi.addAnimeToList(catalogItem, "planToWatch");
      upsertAnimeEntry(created);
      setAddedIds((prev) => new Set(prev).add(item.sequelMalId));
      addToast({
        title: "Added to Plan to Watch",
        description: item.sequelTitle,
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Failed to add sequel",
        description: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setAddingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.sequelMalId);
        return next;
      });
    }
  };

  return (
    <div
      data-testid="missing-sequels-drawer"
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-lg flex-col border-l border-[#76C6D8]/20 bg-[#0B1217] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b border-[#76C6D8]/16 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Sparkles strokeWidth={1.5} className="h-4 w-4 text-[#67D0E4]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#EDF4F7]">
                Missing Sequels Audit
              </h2>
              <p className="text-xs text-[#758D9D]">
                Untracked direct sequels to your Completed anime
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void runAudit()}
              disabled={loading}
              title="Re-scan Completed anime"
              className="gem-btn gem-btn-sm h-8 gap-1 px-2.5 text-xs"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span>Scan</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Missing Sequels Audit"
              className="gem-btn gem-btn-sm h-8 w-8 p-0"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-[#67D0E4]" />
              <p className="text-sm text-[#9BB0BE]">
                Checking relations across your Completed list...
              </p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-[#E5484D]/35 bg-[#3C191D]/40 p-4 text-xs text-[#FCA5A9]">
              {error}
            </div>
          ) : !items || items.length === 0 ? (
            <div className="rounded-xl border border-[#76C6D8]/16 bg-[#0F1820] p-6 text-center">
              <p className="font-display text-sm font-semibold text-[#EDF4F7]">
                All caught up!
              </p>
              <p className="mt-1 text-xs text-[#9BB0BE]">
                Every direct sequel to your Completed anime is already tracked in your list.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-[#9BB0BE]">
                Found{" "}
                <span className="font-mono font-semibold text-[#EDF4F7]">{items.length}</span>{" "}
                untracked {items.length === 1 ? "sequel" : "sequels"}.
              </p>
              {items.map((item) => {
                const isAdding = addingIds.has(item.sequelMalId);
                const isAdded = addedIds.has(item.sequelMalId);
                return (
                  <div
                    key={item.sequelMalId}
                    className="flex items-center gap-3 rounded-xl border border-[#76C6D8]/16 bg-[#0F1820] p-3"
                  >
                    <ReliablePoster
                      coverUrl={item.coverUrl}
                      title={item.sequelTitle}
                      className="h-16 w-11 shrink-0 rounded object-cover"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="truncate font-display text-sm font-semibold text-[#EDF4F7]">
                        {item.sequelTitle}
                      </p>
                      <p className="truncate text-xs text-[#9BB0BE]">
                        Sequel to <span className="text-[#C7D7E0]">{item.sourceTitle}</span>
                      </p>
                      <div className="flex items-center gap-2 text-[11px] text-[#758D9D]">
                        {item.format && (
                          <span className="rounded border border-[#76C6D8]/20 bg-[#142029] px-1.5 py-0.5 text-[#9BB0BE]">
                            {item.format}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void tauriApi.openExternalUrl(item.url)}
                          className="inline-flex items-center gap-1 text-[#67D0E4] hover:underline"
                        >
                          <ExternalLink strokeWidth={1.5} className="h-3 w-3" />
                          <span>MAL</span>
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAddSequel(item)}
                      disabled={isAdding || isAdded}
                      className={`gem-btn gem-btn-sm shrink-0 gap-1 px-2.5 text-xs ${
                        isAdded ? "gem-btn-emerald" : "gem-btn-beryl"
                      }`}
                    >
                      {isAdded ? (
                        <>
                          <Check strokeWidth={1.5} className="h-3.5 w-3.5" />
                          <span>Added</span>
                        </>
                      ) : isAdding ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <>
                          <Plus strokeWidth={1.5} className="h-3.5 w-3.5" />
                          <span>Plan to Watch</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
