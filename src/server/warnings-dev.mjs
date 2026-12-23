// Development and Vitest run from source. Worker threads need their own TypeScript loader.
import { tsImport } from "tsx/esm/api";
await tsImport("./warnings-worker.ts", import.meta.url);
