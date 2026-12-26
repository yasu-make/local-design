import { cloneDocument } from "./document.js";
import type { DesignDocument } from "./types.js";

/** Snapshots own their mutable objects. Moving between stacks transfers ownership. */
export const HISTORY_LIMIT = 100;

export class DocumentHistory {
  private past: DesignDocument[] = [];
  private future: DesignDocument[] = [];
  private current: DesignDocument;

  constructor(initial: DesignDocument) {
    this.current = cloneDocument(initial);
  }

  snapshot() {
    return structuredClone({ past: this.past, current: this.current, future: this.future });
  }

  static restore(snapshot: ReturnType<DocumentHistory["snapshot"]>): DocumentHistory {
    const history = new DocumentHistory(snapshot.current);
    history.past = structuredClone(snapshot.past);
    history.future = structuredClone(snapshot.future);
    return history;
  }

  get document(): DesignDocument {
    return cloneDocument(this.current);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  commit(next: DesignDocument): DesignDocument {
    this.pushPast(this.current);
    this.current = cloneDocument(next);
    this.future = [];
    return next;
  }

  replace(next: DesignDocument): DesignDocument {
    this.current = cloneDocument(next);
    return next;
  }

  reset(next: DesignDocument): DesignDocument {
    this.current = cloneDocument(next);
    this.past = [];
    this.future = [];
    return next;
  }

  undo(): DesignDocument {
    const previous = this.past.pop();
    if (!previous) return this.document;
    this.future.push(this.current);
    this.current = previous;
    return this.document;
  }

  redo(): DesignDocument {
    const next = this.future.pop();
    if (!next) return this.document;
    this.pushPast(this.current);
    this.current = next;
    return this.document;
  }

  private pushPast(doc: DesignDocument): void {
    this.past.push(doc);
    if (this.past.length > HISTORY_LIMIT) this.past.splice(0, this.past.length - HISTORY_LIMIT);
  }
}
