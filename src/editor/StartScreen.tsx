import { useEffect, useState } from "react";
import { ArrowLeft, FilePlus, FolderOpen, Search, Shapes, Square, Gamepad2, AppWindow } from "lucide-react";
import { DOCUMENT_TEMPLATES } from "../core/templates";
import { previewExport, type RecentFile } from "./api";
import { modShortcut, platformModKey } from "./contextMenuItems";
import { AppIcon } from "./AppIcon";
import { COPY } from "./copy";

interface Props {
  recent: RecentFile[];
  current: string | null;
  error: string | null;
  onNew: () => void;
  onTemplate: (id: string) => void;
  onOpen: () => void;
  onResume: () => void;
  onOpenRecent: (path: string) => void;
}

// Render one at a time so a large history does not queue work ahead of opening a file.
function useThumbnails(recent: RecentFile[]) {
  const [images, setImages] = useState<Record<string, string>>({});
  useEffect(() => {
    let stopped = false;
    const urls: string[] = [];
    setImages({});
    async function render() {
      for (const { path } of recent) {
        if (stopped) break;
        try {
          const { blob } = await previewExport({ path, size: "320w" });
          if (stopped) break;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          setImages(previous => ({ ...previous, [path]: url }));
        } catch {
          // A missing font or a damaged document must not block other files.
        }
      }
    }
    const timer = setTimeout(() => void render(), 100);
    return () => {
      stopped = true;
      clearTimeout(timer);
      urls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [recent]);
  return images;
}

export function StartScreen({ recent, error, current, onResume, onNew, onOpen, onTemplate, onOpenRecent }: Props) {
  const [query, setQuery] = useState("");
  const images = useThumbnails(recent);
  const matches = recent.filter(item => item.path.toLowerCase().includes(query.trim().toLowerCase()));
  const open = (item: RecentFile) => item.path === current ? onResume() : onOpenRecent(item.path);
  const mod = platformModKey();
  return (
    <main className="start library">
      <div className="library-body">
        <header>
          <h1><AppIcon size={42} />{COPY.brand}</h1>
          {current && <button onClick={onResume} title={current}><ArrowLeft size={16} />{COPY.resume}<kbd>Esc</kbd></button>}
          <button data-testid="open-button" onClick={onOpen}>
            <FolderOpen size={16} />{COPY.open}<kbd aria-hidden>{modShortcut(mod, "O")}</kbd>
          </button>
          <button className="primary" data-testid="new-button" onClick={onNew}>
            <FilePlus size={16} />{COPY.new}<kbd aria-hidden>{modShortcut(mod, "N")}</kbd>
          </button>
        </header>
        {error && <p role="alert" className="error" data-testid="error-text">{error}</p>}
        <section className="quick-start" aria-label={COPY.newTitle}>
          {DOCUMENT_TEMPLATES.map(template => {
            const Icon = template.id === "blank" ? Square : template.id === "game-icon-512" ? Gamepad2 : AppWindow;
            return (
              <button key={template.id} data-testid={`quick-${template.id}`} onClick={() => onTemplate(template.id)}>
                <Icon size={26} />
                <span>{COPY.template(template.id, template.label)}<small>{template.width} × {template.height}</small></span>
              </button>
            );
          })}
        </section>
        <header>
          <h2>{COPY.recent}</h2>
          {recent.length > 0 && <label>
            <Search size={16} />
            <input type="search" value={query} placeholder={COPY.searchRecent} aria-label={COPY.searchRecent}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && matches[0]) open(matches[0]);
                if (event.key === "Escape") {
                  event.stopPropagation();
                  if (query) setQuery("");
                  else if (current) onResume();
                }
              }} />
          </label>}
        </header>
        {!matches.length && <p className="empty-library">{recent.length ? COPY.noMatches : COPY.startHint}</p>}
        <ul data-testid="recent-list">
          {matches.map(item => (
            <li key={item.path}>
              <button data-testid="recent-item" data-recent-path={item.path} data-doc-content
                title={item.path} onClick={() => open(item)}>
                <span className="thumbnail">
                  {images[item.path] ? <img src={images[item.path]} alt="" /> : <Shapes size={32} />}
                </span>
                <strong>{item.name}</strong>
                <small>{item.path.split(/[/\\]/).slice(-3, -1).join(" / ")}</small>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
