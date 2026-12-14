// Vite fingerprints the same Icon Composer export used by the desktop packager.
const src = new URL("../../desktop/icon.png", import.meta.url).href;

export function AppIcon({ size }: { size: number }) {
  return <img src={src} alt="" width={size} height={size} draggable={false} />;
}
