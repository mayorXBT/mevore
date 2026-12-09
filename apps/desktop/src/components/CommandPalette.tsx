import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, commands, onClose }) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) => cmd.label.toLowerCase().includes(q) || cmd.category.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (filtered.length === 0 ? 0 : (idx + 1) % filtered.length));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) =>
        filtered.length === 0 ? 0 : (idx - 1 + filtered.length) % filtered.length
      );
      return;
    }
    if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      const target = filtered[activeIndex];
      onClose();
      target.run();
    }
  };

  return (
    <div className="iso-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="iso-palette" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="iso-palette-input-row">
          <Search size={15} className="iso-palette-icon" />
          <input
            ref={inputRef}
            type="text"
            className="iso-palette-input"
            placeholder="Jump to a scan, drive, external offload, journal, or setting..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="iso-kbd">Esc</kbd>
        </div>

        <div className="iso-palette-list" role="listbox">
          {filtered.length === 0 ? (
            <div className="iso-palette-empty">No matching actions</div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`iso-palette-item ${idx === activeIndex ? 'iso-palette-item-active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onClose();
                  cmd.run();
                }}
              >
                <span className="iso-palette-item-label">{cmd.label}</span>
                <span className="iso-palette-item-meta">
                  <span className="iso-palette-cat">{cmd.category}</span>
                  {cmd.shortcut && <kbd className="iso-kbd">{cmd.shortcut}</kbd>}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
