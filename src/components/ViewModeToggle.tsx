import { LayoutGrid, List, Table2 } from "lucide-react";

export type ViewMode = "grid" | "list" | "table";

export interface ViewModeToggleProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}

export function ViewModeToggle({ value, onChange }: ViewModeToggleProps) {
  return (
    <div
      role="group"
      aria-label="View layout"
      className="mineral-well inline-flex h-9 items-center gap-1 p-1"
    >
      <button
        type="button"
        onClick={() => onChange("grid")}
        aria-label="Grid view"
        aria-pressed={value === "grid"}
        className={`h-7 gap-1.5 px-3 text-xs transition-colors duration-150 ${
          value === "grid"
            ? "gem-btn gem-btn-beryl gem-btn-sm"
            : "inline-flex items-center rounded font-display font-medium text-[#758D9D] hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65"
        }`}
      >
        <LayoutGrid strokeWidth={1.5} className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Grid</span>
      </button>
      <button
        type="button"
        onClick={() => onChange("list")}
        aria-label="List view"
        aria-pressed={value === "list"}
        className={`h-7 gap-1.5 px-3 text-xs transition-colors duration-150 ${
          value === "list"
            ? "gem-btn gem-btn-beryl gem-btn-sm"
            : "inline-flex items-center rounded font-display font-medium text-[#758D9D] hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65"
        }`}
      >
        <List strokeWidth={1.5} className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">List</span>
      </button>
      <button
        type="button"
        onClick={() => onChange("table")}
        aria-label="Table view"
        aria-pressed={value === "table"}
        className={`h-7 gap-1.5 px-3 text-xs transition-colors duration-150 ${
          value === "table"
            ? "gem-btn gem-btn-beryl gem-btn-sm"
            : "inline-flex items-center rounded font-display font-medium text-[#758D9D] hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/65"
        }`}
      >
        <Table2 strokeWidth={1.5} className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Table</span>
      </button>
    </div>
  );
}
