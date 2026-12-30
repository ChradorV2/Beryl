import { useMemo, useState } from "react";
import { Plus, Tag, X } from "lucide-react";

export const ANIME_TAG_SUGGESTIONS = [
  "Watch next",
  "Waiting for BD",
  "Comfort",
  "With friends",
] as const;

export const MANGA_TAG_SUGGESTIONS = [
  "Read next",
  "Binge",
  "Comfort",
  "Favorites",
] as const;

export function normalizeCustomTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function toggleCustomTag(current: string[], tag: string): string[] {
  const trimmed = tag.trim();
  if (!trimmed) return current;
  const key = trimmed.toLowerCase();
  const exists = current.some((t) => t.toLowerCase() === key);
  if (exists) {
    return current.filter((t) => t.toLowerCase() !== key);
  }
  return normalizeCustomTags([...current, trimmed]);
}

export interface CustomTagEditorProps {
  tags: string[];
  suggestions: string[];
  onChange: (nextTags: string[]) => void;
  ariaLabelPrefix?: string;
}

export function CustomTagEditor({
  tags,
  suggestions,
  onChange,
  ariaLabelPrefix = "Custom tags",
}: CustomTagEditorProps) {
  const [draft, setDraft] = useState("");

  const activeKeys = useMemo(
    () => new Set(tags.map((t) => t.toLowerCase())),
    [tags],
  );

  const availableSuggestions = useMemo(() => {
    const dedup = normalizeCustomTags(suggestions);
    return dedup.filter((s) => !activeKeys.has(s.toLowerCase())).slice(0, 8);
  }, [suggestions, activeKeys]);

  const handleAdd = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const next = normalizeCustomTags([...tags, trimmed]);
    setDraft("");
    if (next.length !== tags.length) {
      onChange(next);
    }
  };

  return (
    <div data-testid="custom-tag-editor" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs text-[#758D9D]">
          <Tag strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
          <span>Local Tags &amp; Shortlists</span>
        </span>
        <span className="font-mono text-[11px] text-[#758D9D]">Stored locally</span>
      </div>

      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <span
              key={tag}
              data-testid={`custom-tag-chip-${tag}`}
              className="mineral-clasp inline-flex items-center gap-1 border border-[#38A3B8]/40 bg-[#143641] px-2 py-0.5 text-xs font-medium text-[#8CE6F7]"
            >
              <span>{tag}</span>
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => onChange(tags.filter((t) => t !== tag))}
                className="rounded-xs p-0.5 text-[#8CE6F7]/80 transition-colors hover:bg-[#1E4D5B] hover:text-[#EDF4F7]"
              >
                <X strokeWidth={1.75} className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAdd();
            }
          }}
          aria-label={`${ariaLabelPrefix} input`}
          placeholder="Add tag (e.g. Watch next, Comfort)..."
          className="mineral-input h-8 flex-1 px-2.5 text-xs"
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={!draft.trim()}
          aria-label={`Add ${ariaLabelPrefix.toLowerCase()}`}
          className="gem-btn gem-btn-sm h-8 gap-1 px-2.5 text-xs"
        >
          <Plus strokeWidth={1.75} className="h-3.5 w-3.5" />
          <span>Add</span>
        </button>
      </div>

      {availableSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] text-[#758D9D]">Quick add:</span>
          {availableSuggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onChange(toggleCustomTag(tags, suggestion))}
              className="mineral-clasp cursor-pointer border border-[#76C6D8]/20 bg-[#121D24] px-2 py-0.5 text-[11px] text-[#9BB0BE] transition-colors hover:border-[#67D0E4]/45 hover:bg-[#182934] hover:text-[#EDF4F7]"
            >
              + {suggestion}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
