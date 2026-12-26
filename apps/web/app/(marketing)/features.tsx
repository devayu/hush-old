import askDark from "./ask-dark.webp";
import askLight from "./ask-light.webp";
import gridDark from "./grid-dark.webp";
import gridLight from "./grid-light.webp";
import { Frame, INSET, Panel, Section, Shot, Title } from "./panel";
import sharedDark from "./shared-dark.webp";
import sharedLight from "./shared-light.webp";
import vercelDark from "./vercel-dark.webp";
import vercelLight from "./vercel-light.webp";

/** The pictures are of the real dashboard. `bun run --cwd e2e shots` takes them again. */
export function Keys() {
  return (
    <Section id="features">
      <div className={INSET}>
        <Title id="features" rest="In every project and environment.">
          See every key.
        </Title>
      </div>
      <Frame className="md:grid-cols-[3fr_2fr] lg:grid-cols-[2fr_1fr]">
        <Panel name="Missing keys." line="See where one is not set.">
          <Shot
            light={gridLight}
            dark={gridDark}
            alt="The keys of a project, with dev, staging and prod as columns. REDIS_URL is missing in staging."
            x={288}
            y={267}
            className="mask-r-from-90% [--u:min(0.7px,calc(100cqw/520))] lg:mask-r-from-100% lg:[--u:calc(100cqw/706)]"
          />
        </Panel>
        <Panel name="Shared keys." line="Change one once, for every project.">
          <Shot
            light={sharedLight}
            dark={sharedDark}
            alt="The shared key OPENAI_API_KEY, with a value for each environment and the projects that use it."
            x={481}
            y={1}
          />
        </Panel>
      </Frame>
    </Section>
  );
}

export function Share() {
  return (
    <Section id="share">
      <div className={INSET}>
        <Title id="share" rest="Send a link, or connect your site.">
          Never paste a key into a chat.
        </Title>
      </div>
      <Frame className="md:grid-cols-2">
        <Panel name="Ask for a key." line="They need no account to send it.">
          <Shot
            light={askLight}
            dark={askDark}
            alt="The page someone sees when you ask them for two keys, with a field for each."
            x={95}
            y={93}
            className="lg:[--u:0.95px]"
          />
        </Panel>
        <Panel name="Vercel." line="Your site gets its keys from hush.">
          <Shot
            light={vercelLight}
            dark={vercelDark}
            alt="Three projects linked to Vercel, each with its production and preview keys up to date."
            x={49}
            y={217}
            className="lg:[--u:0.95px]"
          />
        </Panel>
      </Frame>
    </Section>
  );
}
