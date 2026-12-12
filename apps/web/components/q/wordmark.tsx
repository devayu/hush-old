import { PixelIcon } from "./pixel-icon";

export function Wordmark() {
  return (
    <span className="inline-flex -rotate-3 items-center gap-2 bg-white px-3 py-0.5 type-pixel-22 text-(--cobalt)">
      <PixelIcon name="lock" className="size-5" />
      hush
    </span>
  );
}
