/**
 * Where the first-load animation may play: the landing page and the dashboard. Not on public and legal pages, not on
 * `/connect` and `/vercel/callback`, where someone is in the middle of something, and not on `/_design`.
 */
export const INTRO_PAGES =
  /^\/(?:(?!(?:login|terms|privacy|security|install|agents|connect|send|vercel|open|api)(?:\/|$))[a-z0-9][a-z0-9-]*(?:\/[^.]*)?)?$/;

/**
 * Noise goes quiet, becomes the pixel lock, and its keyhole opens onto the page. `components/q/intro.tsx` puts this
 * function into the page as text, so it runs before the first paint: it can't use anything from outside itself.
 *
 * `pages` is the source of `INTRO_PAGES`. Without it the animation plays now, for the replay button on `/_design`.
 */
export function playIntro(pages?: string) {
  const root = document.documentElement;
  if (pages !== undefined) {
    if (!new RegExp(pages).test(location.pathname)) return;
    // A tab opened from another page of hush is not a first visit, except when sign-in sends someone on.
    const from = document.referrer;
    if (from.startsWith(`${location.origin}/`) && !from.startsWith(`${location.origin}/login`)) return;
  }
  if (matchMedia("(prefers-reduced-motion: reduce), (prefers-contrast: more), (forced-colors: active)").matches) return;
  const canvas = document.querySelector<HTMLCanvasElement>(".intro canvas");
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;

  const QUIET = 460; // the wave is a flat line
  const GATHERED = 740; // the line is an open lock
  const SHUT = 800;
  const OPEN = 860; // the keyhole starts to widen
  const END = 1260;

  // Square blocks, the size the theme change uses. An even number of columns puts the lock in the middle.
  const tile = Math.max(10, Math.ceil(innerHeight / 72));
  const width = Math.ceil(innerWidth / tile / 2) * 2;
  const height = Math.ceil(innerHeight / tile / 2) * 2;
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = `${width * tile}px`;
  canvas.style.height = `${height * tile}px`;
  const midX = width / 2;
  const midY = height / 2;

  // The lock of `PixelIcon`: [x, y, 1 for the shackle].
  const lock: [number, number, number][] = [];
  for (let x = 1; x < 15; x++) {
    for (let y = 1; y < 15; y++) {
      const body = y > 6 && !((x === 7 || x === 8) && y > 8 && y < 13);
      const across = Math.abs(x - 7.5);
      const shackle = y < 7 && across < Math.min(5, y + 2) && across > (y < 3 ? -1 : y === 3 ? 2 : 3);
      if (body || shackle) lock.push([x, y, shackle ? 1 : 0]);
    }
  }
  // One leg stays in the lock while the shackle is up.
  for (const x of [3, 4]) lock.push([x, 5, 0], [x, 6, 0]);
  lock.sort((a, b) => a[0] - b[0]);
  const blocks = Math.max(lock.length, width);

  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const smooth = (n: number) => n * n * (3 - 2 * n);
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const grain = (x: number, y: number) => ((bayer[(y % 4) * 4 + (x % 4)] ?? 0) + 0.5) / 16;

  const paint = (t: number) => {
    ctx.fillStyle = "#1025df";
    ctx.fillRect(0, 0, width, height);
    if (t < QUIET) {
      // Four or five poses, each quieter: under 1% of the blocks change between white and blue three times.
      const pose = Math.floor(t / 80);
      for (let x = 0; x < width; x++) {
        const side = Math.abs(x + 0.5 - midX) / midX;
        const loud = 1 - smooth(clamp((t - 60 + side * 120) / (QUIET - 60)));
        const voice = Math.abs(
          Math.sin(x * 0.9 + pose * 1.9) * Math.sin(x * 0.23 - pose * 0.8) + 0.35 * Math.sin(x * 2.3),
        );
        const reach = x % 2 ? 0 : Math.round(loud * height * 0.34 * (0.12 + voice) * (1 - side * 0.45));
        for (let y = -reach; y <= reach; y++) {
          const far = Math.abs(y) / (reach + 1);
          ctx.fillStyle = far < 0.45 + grain(x >> 1, y + height) * 0.4 ? "#fff" : "#2f55ff";
          ctx.fillRect(x, midY + y, 1, 1);
        }
        ctx.fillStyle = "#fff";
        ctx.fillRect(x, midY, 1, 1);
      }
      return;
    }
    ctx.fillStyle = "#fff";
    const lift = t < (GATHERED + SHUT) / 2 ? 2 : t < SHUT ? 1 : 0;
    for (let i = 0; i < blocks; i++) {
      const [x, y, shackle] = lock[Math.floor((i * lock.length) / blocks)] ?? [0, 0, 0];
      const from = Math.floor((i * width) / blocks);
      // The ends of the line move first, and each block leaves the line at its own moment.
      const side = Math.abs(from + 0.5 - midX) / midX;
      const p = clamp((t - QUIET - (1 - side) * 40) / (GATHERED - QUIET - 60));
      const across = 1 - (1 - p) ** 3;
      const up = smooth(clamp(p * 2 - grain(i, i >> 2)));
      ctx.fillRect(
        Math.round(from + (midX - 8 + x - from) * across),
        Math.round(midY + (y - 8 - shackle * lift) * up),
        1,
        1,
      );
    }
    if (t < OPEN) return;

    const p = (t - OPEN) / (END - OPEN);
    const radius = p ** 1.8 * (Math.hypot(midX, midY) + 14);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const far = Math.hypot(x + 0.5 - midX, (y + 0.5 - midY - 3) * (1 - 0.4 * (1 - p) ** 4));
        const depth = radius - far + grain(x, y) * Math.min(6, radius / 3);
        if (depth < 0) continue;
        if (depth > 3) ctx.clearRect(x, y, 1, 1);
        else {
          ctx.fillStyle = depth > 1.5 ? "#fff" : "#2f55ff";
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  };

  // Not `scroll`: the browser does that by itself, for a link to a part of the page or after a reload.
  const inputs = ["pointerdown", "keydown", "wheel", "touchstart", "resize"];
  let frame = 0;
  const finish = () => {
    cancelAnimationFrame(frame);
    for (const name of inputs) removeEventListener(name, finish, true);
    delete root.dataset.intro;
  };
  let start: number | undefined;
  const step = (now: number) => {
    start ??= now;
    if (now - start >= END) return finish();
    paint(now - start);
    frame = requestAnimationFrame(step);
  };
  const play = () => {
    if (pages !== undefined) {
      try {
        if (sessionStorage.getItem("intro")) return;
        sessionStorage.setItem("intro", "1");
      } catch {
        return; // No storage, so no way to know if it played before.
      }
    }
    for (const name of inputs) addEventListener(name, finish, { capture: true, passive: true });
    paint(0);
    root.dataset.intro = "";
    frame = requestAnimationFrame(step);
  };
  // The browser may load a page before it is asked for, or in a tab behind this one. It plays when someone looks.
  if (document.hidden) document.addEventListener("visibilitychange", play, { once: true });
  // Whoever waited 3 seconds has waited enough.
  else if (pages === undefined || performance.now() < 3000) play();
}
