import { useEffect, useState } from "react";
import type { Frame } from "../core/types";
import { previewReview } from "./api";
import { COPY } from "./copy";
import "./frame-warnings.css";

interface Props {
  filePath: string;
  frame: Frame;
}

/** The frame at 320w, 160w, and 160w gray, from the saved file; refreshed when the frame changes. */
export function ReviewPreview({ filePath, frame }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    const timer = window.setTimeout(() => {
      void previewReview({ path: filePath, frameId: frame.id })
        .then((blob) => {
          if (stale) return;
          setFailed(false);
          setUrl(URL.createObjectURL(blob));
        })
        .catch(() => {
          if (!stale) setFailed(true);
        });
    }, 300);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [filePath, frame]);

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  return (
    <div className="export-preview-block" data-testid="export-review">
      <span>{COPY.warnings.review}</span>
      <div className="review-preview">
        {failed ? (
          <span className="review-preview-error">{COPY.warnings.reviewFailed}</span>
        ) : url ? (
          <img src={url} alt="" data-testid="export-review-image" />
        ) : null}
      </div>
    </div>
  );
}
