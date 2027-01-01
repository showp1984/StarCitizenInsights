// Calls `refresh` every `everyMs` while the window shows. While it's hidden (minimized, or covered by the game) nothing
// is drawn, so as soon as it shows again it catches up instead of keeping the old figures until the next turn.
export function keepFresh(refresh, everyMs, doc = document) {
  let timer;
  const start = () => {
    clearInterval(timer);
    timer = setInterval(() => { if (!doc.hidden) refresh(); }, everyMs);
  };
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) return;
    refresh();
    start();
  });
  start();
}
