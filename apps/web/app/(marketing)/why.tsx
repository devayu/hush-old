import { LaptopIcon, ServerIcon } from "lucide-react";
import { COLUMN } from "./panel";
import { Reveal } from "./reveal";

const BLOCK = "reveal flex min-h-80 flex-col justify-between gap-12 p-5 sm:p-8 lg:min-h-[26rem]";

/** Two reasons to choose hush, as blocks of colour between the quieter sections. */
export function Why() {
  return (
    <Reveal aria-labelledby="why" className={`${COLUMN} pt-24 max-md:px-5 max-md:sm:px-8`}>
      <h2 id="why" className="sr-only">
        Why hush
      </h2>
      <ul className="grid gap-2 md:grid-cols-[1fr_2fr]">
        <li className={`${BLOCK} bg-(--cobalt) text-white`}>
          <h3 className="max-w-[12ch] type-section">Free, with no paid plan</h3>
          <span aria-hidden="true" className="-ml-2 font-pixel text-[110px] leading-none lg:text-[154px]">
            $0
          </span>
        </li>
        <li className={`${BLOCK} bg-foreground text-background [--i:1]`}>
          <h3 className="max-w-[14ch] type-section">Develop without a connection</h3>
          <div aria-hidden="true" className="flex items-center">
            <span className="grid size-16 shrink-0 place-items-center bg-(--cobalt) text-white lg:size-24">
              <LaptopIcon className="size-7 lg:size-10" />
            </span>
            <span className="relative h-0 grow border-t-2 border-dotted border-current/50">
              <span className="loop-cut absolute inset-x-0 -top-0.5 h-0.5 bg-current [clip-path:inset(0_100%_0_0)]" />
            </span>
            <span className="relative grid size-16 shrink-0 place-items-center border border-current/50 lg:size-24">
              <ServerIcon className="size-7 opacity-60 lg:size-10" />
              <span className="loop-off absolute -inset-px grid place-items-center bg-(--cobalt) text-white opacity-0">
                <ServerIcon className="size-7 lg:size-10" />
              </span>
            </span>
          </div>
        </li>
      </ul>
    </Reveal>
  );
}
