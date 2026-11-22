/**
 * 仮: 未確定の既定値はすべてここに集約する。
 * プロダクト判断が固まったらこのファイルだけを更新する。
 */
export const DEFAULTS = {
  documentVersion: 1,
  pageName: "ページ 1",
  frameName: "フレーム 1",
  frameWidth: 800,
  frameHeight: 600,
  frameFill: "#ffffff",
  fill: "#4A90D9",
  stroke: "#222222",
  strokeWidth: 1,
  opacity: 1,
  cornerRadius: 0,
  rotation: 0,
  fontFamily: "sans-serif",
  fontSize: 16,
  fontWeight: 400,
  textFill: "#222222",
  textContent: "テキスト",
  serverHost: "127.0.0.1",
  serverPort: 4173,
  autosaveMs: 400,
  watchDebounceMs: 150,
  /** 画素差分の許容割合（0–1）。レンダリング一貫性テストで使用。ブラウザと resvg のアンチエイリアス差を見込む。 */
  pixelDiffThreshold: 0.12,
  /** 画素差分の1画素あたり許容（0–1）。 */
  pixelMatchTolerance: 0.2,
} as const;

export const FILE_EXTENSION = ".design.json";
export const TOOL_NAME = "local-design";
export const TOOL_VERSION = "0.1.0";
