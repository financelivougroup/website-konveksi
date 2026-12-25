import { useRef } from 'react';
import { Search, X } from 'lucide-react';

interface SearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  recordCount: number;
}

export function SearchBar({ query, onQueryChange, recordCount }: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="h-[48px] bg-white flex items-center justify-between px-6 gap-3 flex-shrink-0">
      <div className="relative w-[240px]">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
        <input
          ref={inputRef}
          type="search"
          aria-label="Cari di tampilan ini"
          placeholder="Cari"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          className={`w-full h-8 bg-slate-50 border border-gray-200 rounded-lg pl-9 ${query ? 'pr-8' : 'pr-3'} text-[13px] text-slate-700 placeholder-gray-400 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200 transition-[border-color,box-shadow,background-color] [&::-webkit-search-cancel-button]:hidden`}
        />
        {query && (
          <button
            type="button"
            aria-label="Bersihkan pencarian"
            title="Clear search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { onQueryChange(''); inputRef.current?.focus(); }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-slate-600"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      <span className="text-[11px] text-muted-foreground font-medium">{recordCount} records</span>
    </div>
  );
}
