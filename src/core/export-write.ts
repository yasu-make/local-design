import { lstat } from "node:fs/promises";

export class ExportExistsError extends Error {
  readonly files: string[];

  constructor(files: string[]) {
    super(files.length === 1 ? `File already exists: ${files[0]}` : `Files already exist: ${files.join(", ")}`);
    this.name = "ExportExistsError";
    this.files = files;
  }
}

export class ExportTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportTargetError";
  }
}

export class ExportCollisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportCollisionError";
  }
}

export async function assertWritableFiles(paths: string[], overwrite: boolean): Promise<void> {
  const existing: string[] = [];
  for (const filePath of paths) {
    try {
      const stat = await lstat(filePath);
      if (stat.isDirectory()) {
        throw new ExportTargetError(`Refusing to overwrite directory: ${filePath}`);
      }
      existing.push(filePath);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === "ENOENT") continue;
      throw error;
    }
  }
  if (existing.length > 0 && !overwrite) {
    throw new ExportExistsError(existing);
  }
}
