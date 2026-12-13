import { useEffect, useRef, useState } from "react";
import { Link2 } from "lucide-react";
import { publishSelection } from "./api";

interface Props {
  path: string;
  frameId: string;
  ids: string[];
  unsaved: boolean;
}

export function ShareSelection({ path, frameId, ids, unsaved }: Props) {
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(false);

  const current = useRef({ frameId, ids, unsaved });
  current.current = { frameId, ids, unsaved };
  const send = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!active) return;
    const session = crypto.randomUUID();
    let stopped = false;
    let queue = Promise.resolve();
    const post = () => {
      queue = queue.then(async () => {
        if (stopped) return;
        await publishSelection(path, session, current.current);
        if (!stopped) setFailed(false);
      }).catch(() => { if (!stopped) setFailed(true); });
    };
    send.current = post;
    const timer = setInterval(post, 15000);
    const revoke = () => void publishSelection(path, session, null).catch(() => {});
    window.addEventListener("pagehide", revoke);
    return () => {
      stopped = true;
      send.current = null;
      window.removeEventListener("pagehide", revoke);
      clearInterval(timer);
      void queue.then(revoke);
    };
  }, [path, active]);
  useEffect(() => { send.current?.(); }, [frameId, ids, unsaved, active]);
  return (
    <button data-testid="share-selection" aria-pressed={active} onClick={() => { setFailed(false); setActive(!active); }}
      title="Share the current frame, selection IDs and save state with local MCP clients for this document">
      <Link2 size={13} />{failed ? "Sharing interrupted" : active ? "Sharing with MCP" : "Share with MCP"}
    </button>
  );
}
