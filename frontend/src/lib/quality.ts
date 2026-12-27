export const modes = ['Auto', 'High quality', 'Balanced', 'Performance'] as const;
export type Quality = (typeof modes)[number];
const storage = 'finsight-quality';

export function preference(): Quality {
  try {
    const saved = localStorage.getItem(storage);
    return modes.find((m) => m === saved) ?? 'Auto';
  } catch {
    return 'Auto';
  }
}

export function selectQuality(mode: Quality) {
  try {
    localStorage.setItem(storage, mode);
  } catch {
    /* session only */
  }
  window.dispatchEvent(new CustomEvent('quality-change', { detail: mode }));
}

export function resolveQuality(
  mode: Quality,
  reduced: boolean,
  depth: boolean,
  constrained: boolean,
  frameMs?: number,
) {
  if (reduced || mode === 'Performance') return 'flat';
  if (mode === 'Balanced' || !depth) return 'balanced';
  if (mode === 'High quality') return 'high';
  if (constrained || (frameMs && frameMs > 32)) return 'flat';
  return frameMs && frameMs <= 20 ? 'high' : 'balanced';
}

export function watchQuality() {
  const root = document.documentElement;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const device = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  const constrained =
    (device.deviceMemory ?? 8) <= 2 ||
    (navigator.hardwareConcurrency || 8) <= 2 ||
    !!device.connection?.saveData;
  const depth =
    CSS.supports('transform-style', 'preserve-3d') && CSS.supports('perspective', '900px');
  let mode = preference();
  let frame = 0;
  let frameMs: number | undefined;
  function update(event?: Event) {
    if (event instanceof CustomEvent) mode = event.detail;
    if (event instanceof StorageEvent) mode = preference();
    cancelAnimationFrame(frame);
    root.toggleAttribute('data-paused', document.hidden);
    root.dataset.quality = resolveQuality(mode, motion.matches, depth, constrained, frameMs);
    if (
      document.hidden ||
      mode !== 'Auto' ||
      frameMs ||
      root.dataset.quality !== 'balanced' ||
      !depth
    )
      return;
    // A single bounded sample. Never start a permanent render loop.
    let start = 0,
      count = 0;
    function sample(time: number) {
      if (!count) start = time;
      if (++count <= 16) frame = requestAnimationFrame(sample);
      else {
        frameMs = (time - start) / 16;
        update();
      }
    }
    frame = requestAnimationFrame(sample);
  }
  update();
  motion.addEventListener('change', update);
  window.addEventListener('quality-change', update);
  window.addEventListener('storage', update);
  document.addEventListener('visibilitychange', update);
  return () => {
    cancelAnimationFrame(frame);
    motion.removeEventListener('change', update);
    window.removeEventListener('quality-change', update);
    window.removeEventListener('storage', update);
    document.removeEventListener('visibilitychange', update);
  };
}
