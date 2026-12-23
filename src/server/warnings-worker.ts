import { parentPort, workerData } from "node:worker_threads";
import { frameWarnings } from "../core/frame-warnings.js";
import type { PreparedFrame } from "../core/export-prepare.js";

const { frame, fontFiles } = workerData as PreparedFrame;
parentPort!.postMessage(frameWarnings(frame, fontFiles));
