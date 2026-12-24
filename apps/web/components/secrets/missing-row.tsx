import { TruncatedText } from "@/components/q/truncated-text";
import { GuardedButton } from "@/components/q/write-guard";

const CELL =
  "border-line border-b px-pane align-middle transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover";

function Missing() {
  return (
    <span className="inline-flex items-center gap-2 type-label text-foreground-3">
      <span aria-hidden="true" className="dither-50 dither-ink-muted size-2.5 shrink-0" />
      Missing
    </span>
  );
}

/** A key other environments have and this one does not. It sits in the table, so the gap shows where the value goes. */
export function MissingRow({
  name,
  env,
  desktop,
  onAdd,
}: {
  name: string;
  env: string;
  desktop: boolean;
  onAdd: (target: { key: string; el: HTMLElement }) => void;
}) {
  return (
    <tr className="draft-row group h-row">
      <th scope="row" className={`max-w-0 py-1 text-left font-normal max-md:py-2 max-md:pr-1 ${CELL}`}>
        <TruncatedText
          text={name}
          className="type-mono text-foreground-2 max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere]"
        />
        {desktop ? null : <Missing />}
      </th>
      <td className={`max-md:hidden ${CELL}`}>{desktop ? <Missing /> : null}</td>
      <td className={`max-md:hidden ${CELL}`} />
      <td className={`max-md:hidden ${CELL}`} />
      <td className={`max-md:hidden max-xl:px-0 ${CELL}`} />
      <td className={`py-1 text-right md:py-0 max-md:w-px ${CELL} px-1`}>
        <GuardedButton
          variant="ghost"
          className="px-2 text-foreground-2 md:h-8"
          aria-label={`Add ${name} to ${env}`}
          onClick={(e) => onAdd({ key: name, el: e.currentTarget })}
        >
          Add value
        </GuardedButton>
      </td>
    </tr>
  );
}
