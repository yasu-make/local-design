import { cloneDocument } from "./document.js";
import type { DesignDocument } from "./types.js";

/** Each entry is a full document copy (images included), so the undo stack must be bounded. */
export const HISTORY_LIMIT = 100;

export class DocumentHistory {
  private past: DesignDocument[] = [];
  private future: DesignDocument[] = [];
  private current: DesignDocument;

  constructor(initial: DesignDocument) {
    this.current = cloneDocument(initial);
  }

  get document(): DesignDocument {
    return this.current;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  commit(next: DesignDocument): DesignDocument {
    this.pushPast(cloneDocument(this.current));
    this.current = cloneDocument(next);
    this.future = [];
    return this.current;
  }

  replace(next: DesignDocument): DesignDocument {
    this.current = cloneDocument(next);
    return this.current;
  }

  reset(next: DesignDocument): DesignDocument {
    this.current = cloneDocument(next);
    this.past = [];
    this.future = [];
    return this.current;
  }

  undo(): DesignDocument {
    const previous = this.past.pop();
    if (!previous) return this.current;
    this.future.push(cloneDocument(this.current));
    this.current = previous;
    return this.current;
  }

  redo(): DesignDocument {
    const next = this.future.pop();
    if (!next) return this.current;
    this.pushPast(cloneDocument(this.current));
    this.current = next;
    return this.current;
  }

  private pushPast(doc: DesignDocument): void {
    this.past.push(doc);
    if (this.past.length > HISTORY_LIMIT) this.past.splice(0, this.past.length - HISTORY_LIMIT);
  }
}
