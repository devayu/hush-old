/** What the browser compares the new picture with: a password or an open value must not stay in it. */
export const CREDENTIAL_ON_SCREEN = '.bg-revealed, input[autocomplete$="-password"][type="text"]';

// A circle sampled one horizontal row at a time. Keep the same number of
// vertices in each frame so the browser can interpolate the moving edge.
export function revealFrames(x: number, y: number) {
  const { innerWidth: w, innerHeight: h } = window;
  const tile = Math.max(10, Math.ceil(h / 72));
  const end = Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) + tile * 2;
  return Array.from({ length: 49 }, (_, frame) => {
    const radius = (end * frame) / 48;
    const left = [];
    const right = [];
    for (let top = 0; top < h; top += tile) {
      const distance = top + tile / 2 - y;
      const length = Math.sqrt(Math.max(0, radius ** 2 - distance ** 2));
      const span = Math.round(length / tile) * tile;
      const bottom = top + tile;
      left.push(`${x - span}px ${top}px, ${x - span}px ${bottom}px`);
      right.push(`${x + span}px ${bottom}px, ${x + span}px ${top}px`);
    }
    return { clipPath: `polygon(${left.join(",")},${right.reverse().join(",")})` };
  });
}
