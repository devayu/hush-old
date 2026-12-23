import { PixelIcon } from "@/components/q/pixel-icon";
import { cn } from "@/lib/utils";

/** What locks what. */
export function KeyChain({ kms }: { kms: boolean }) {
  const steps = [
    { name: "Your value", where: "Locked in the database", icon: "log" },
    { name: "Data key", where: "New for every version, stored locked", icon: "key" },
    { name: "Environment key", where: "One for each environment, stored locked", icon: "folder" },
    {
      name: "Master key",
      where: kms ? "Inside Google Cloud KMS. Never leaves it" : "Kept outside the database",
      icon: "lock",
    },
  ] as const;
  return (
    <ol className="grid gap-px sm:grid-cols-2 lg:grid-cols-4">
      {steps.map(({ name, where, icon }, i) => {
        const next = steps[i + 1]?.name;
        return (
          <li
            key={name}
            className={cn("flex flex-col gap-1 px-5 py-5", next ? "bg-surface" : "bg-(--cobalt) text-white")}
          >
            <PixelIcon name={icon} className="mb-2 size-6" />
            <span className={cn("font-semibold", next && "text-foreground")}>{name}</span>
            <span className="type-body">{where}</span>
            {next ? <span className="mt-3 type-body text-foreground-3">Locked by the {next.toLowerCase()}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
