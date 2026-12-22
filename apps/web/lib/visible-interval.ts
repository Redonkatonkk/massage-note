/**
 * `setInterval` that skips ticks while the page is hidden. Status polls in background tabs kept reading D1 all day;
 * the next visible tick (or a realtime refresh) catches up.
 */
export function setVisibleInterval(callback: () => void, ms: number) {
  return window.setInterval(() => {
    if (document.visibilityState !== "hidden") callback();
  }, ms);
}
