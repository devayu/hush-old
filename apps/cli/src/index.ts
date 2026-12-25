import { type ParseArgsConfig, parseArgs } from "node:util";
import { cacheClear } from "./commands/cache";
import { check } from "./commands/check";
import { get } from "./commands/get";
import { importSecrets } from "./commands/import";
import { init } from "./commands/init";
import { login } from "./commands/login";
import { logout } from "./commands/logout";
import { ls } from "./commands/ls";
import { pull } from "./commands/pull";
import { PUSH_USAGE, pushVercel } from "./commands/push";
import { rm } from "./commands/rm";
import { run } from "./commands/run";
import { scan } from "./commands/scan";
import { set } from "./commands/set";
import { tokenCreate, tokenLs, tokenRevoke } from "./commands/token";
import { up } from "./commands/up";
import { whoami } from "./commands/whoami";
import { CliError, EXIT } from "./errors";
import { VERSION } from "./http";

const HELP = `hush ${VERSION} - developer secrets

usage:
  hush up [-p NAME] [-y] [--overwrite]                        set up the project in this folder and import its env files
  hush scan [FOLDER] [--dry-run] [-y] [--no-shared]           find every project in a folder and import the ones you choose
  hush login [--token] [--api URL]                            sign in through the browser, or with an API token
  hush logout [--keep-token]                                  revoke current token, clear its cache and host entry
  hush whoami [--json]                                        show current user, org, token and resolved target
  hush init [-p P] [-e E] [--org O] [--force]                 write .hush.json (interactive picker without -p)
  hush run [options] -- <cmd> [args...]                       run <cmd> with secrets injected
  hush check [-p P] [-e E] [--names-only]                     find keys the code needs and an environment lacks
  hush pull [-p P] [-e E] [--format dotenv|shell|json] [-o F] export secrets to file or pipe (never cached)
  hush push vercel [-p P] [-e E] [--dry-run] [-y]             copy secrets to a Vercel project's env settings
  hush ls [-p P] [-e E] [--reveal] [--json]                   list secrets
  hush get <KEY> [-p P] [-e E]                                print one secret value
  hush set <KEY> | <KEY=VALUE> [-p P] [-e E]                  create or update a secret
  hush rm <KEY> [-y] [-p P] [-e E]                            delete a secret
  hush import <FILE> [--overwrite] [-p P] [-e E]              import secrets from a .env file
  hush token create --name N [-p P] [-e E] [--read-only]
                    [--expires-hours H | --expires-days D | --no-expiry]
  hush token ls [--json]                                      list org tokens
  hush token revoke <ID>                                      revoke token and drop its local cache
  hush cache clear                                            delete local cache and keychain item

run options:
  --preserve-env[=K1,K2]  keep existing shell env vars (all, or listed keys)
  --command <sh>          run via sh -c <sh> instead of -- <cmd>
  --no-cache              bypass local cache (no read or write)
  --refresh               ignore TTL; must reach API
  --no-stale              do not fall back to stale cache when API is unreachable

push vercel options (token from VERCEL_TOKEN or a hidden prompt):
  --target <name>         production, preview or development (default follows -e)
  --vercel-project <id>   default: VERCEL_PROJECT_ID, then .vercel/project.json
  --vercel-team <id>      team_... (default: VERCEL_ORG_ID, then .vercel/project.json)
  --only <K1,K2>          push these keys (default: "push.vercel" in .hush.json, else all)
  --dry-run               show key names that would change, push nothing
  -y, --yes               skip the confirmation (required without a terminal)

global options:
  --api <url>             API base URL
  --org <slug>            organization slug
  -p, --project <slug>    project slug
  -e, --env <slug>        environment slug
  -h, --help              show this help
  -v, --version           print the version
`;

type OptionsSchema = NonNullable<ParseArgsConfig["options"]>;

const BASE_OPTIONS = {
  help: { type: "boolean", short: "h" },
  api: { type: "string" },
  org: { type: "string" },
} satisfies OptionsSchema;

const TARGET_OPTIONS = {
  ...BASE_OPTIONS,
  project: { type: "string", short: "p" },
  env: { type: "string", short: "e" },
} satisfies OptionsSchema;

/** Flags that take a following value token (used only to locate the subcommand positional). */
const VALUE_FLAGS = new Set([
  "--api",
  "--org",
  "-p",
  "--project",
  "-e",
  "--env",
  "--command",
  "--format",
  "-o",
  "--out",
  "--name",
  "--expires-days",
  "--expires-hours",
  "--target",
  "--vercel-project",
  "--vercel-team",
  "--only",
]);

function extractCommandName(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a.startsWith("-")) {
      if (!a.includes("=") && VALUE_FLAGS.has(a)) i++;
      continue;
    }
    return a;
  }
  return undefined;
}

/**
 * Extracts `--preserve-env` (boolean all) and `--preserve-env=K1,K2` (specific keys)
 * before `parseArgs`, since `node:util` does not allow an option to be both boolean and string.
 */
function extractPreserveEnv(args: string[]): { args: string[]; preserveEnv: true | string[] | undefined } {
  const rest: string[] = [];
  let preserveEnv: true | string[] | undefined;
  for (const a of args) {
    if (a === "--preserve-env") {
      preserveEnv = true;
    } else if (a.startsWith("--preserve-env=")) {
      const list = a
        .slice("--preserve-env=".length)
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (preserveEnv !== true) {
        preserveEnv = preserveEnv ? [...preserveEnv, ...list] : list;
      }
    } else {
      rest.push(a);
    }
  }
  return { args: rest, preserveEnv };
}

function parseCommand<T extends OptionsSchema>(args: string[], options: T) {
  return parseArgs({ args, allowPositionals: true, strict: true, options });
}

async function main(argv: string[]): Promise<number> {
  const dash = argv.indexOf("--");
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const child = dash === -1 ? [] : argv.slice(dash + 1);

  const cmd = extractCommandName(own);

  if (!cmd) {
    const { values } = parseCommand(own, {
      ...BASE_OPTIONS,
      version: { type: "boolean", short: "v" },
    });
    if (values.version) {
      process.stdout.write(`${VERSION}\n`);
      return 0;
    }
    process.stdout.write(HELP);
    return values.help ? 0 : EXIT.usage;
  }

  switch (cmd) {
    case "login": {
      const { values, positionals } = parseCommand(own, { ...BASE_OPTIONS, token: { type: "boolean" } });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) throw new CliError("usage: hush login [--token] [--api URL]", EXIT.usage);
      return await login({ api: values.api, token: values.token });
    }

    case "up": {
      const { values, positionals } = parseCommand(own, {
        ...BASE_OPTIONS,
        project: { type: "string", short: "p" },
        yes: { type: "boolean", short: "y" },
        overwrite: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) throw new CliError("usage: hush up [-p NAME] [-y] [--overwrite]", EXIT.usage);
      return await up(values);
    }

    case "scan": {
      const { values, positionals } = parseCommand(own, {
        ...BASE_OPTIONS,
        yes: { type: "boolean", short: "y" },
        "dry-run": { type: "boolean" },
        "no-shared": { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 2) {
        throw new CliError("usage: hush scan [FOLDER] [--dry-run] [-y] [--no-shared]", EXIT.usage);
      }
      return await scan({ ...values, dryRun: values["dry-run"], noShared: values["no-shared"] }, positionals[1]);
    }

    case "logout": {
      const { values, positionals } = parseCommand(own, {
        ...BASE_OPTIONS,
        "keep-token": { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) throw new CliError("usage: hush logout [--keep-token]", EXIT.usage);
      return await logout({ api: values.api, org: values.org, keepToken: values["keep-token"] });
    }

    case "whoami": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        json: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) throw new CliError("usage: hush whoami [--json]", EXIT.usage);
      return await whoami({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        json: values.json,
      });
    }

    case "init": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        force: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) {
        throw new CliError("usage: hush init [-p project] [-e env] [--org org] [--force]", EXIT.usage);
      }
      return await init({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        force: values.force,
      });
    }

    case "run": {
      const { args: cleaned, preserveEnv } = extractPreserveEnv(own);
      const { values, positionals } = parseCommand(cleaned, {
        ...TARGET_OPTIONS,
        command: { type: "string" },
        "no-cache": { type: "boolean" },
        refresh: { type: "boolean" },
        "no-stale": { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) {
        throw new CliError(
          'usage: hush run [-p project] [-e env] [--command "<sh>"] -- <command> [args...]',
          EXIT.usage,
        );
      }
      if (dash === -1 && values.command === undefined) {
        throw new CliError(
          'usage: hush run [-p project] [-e env] [--command "<sh>"] -- <command> [args...]',
          EXIT.usage,
        );
      }
      return await run(
        {
          api: values.api,
          org: values.org,
          project: values.project,
          env: values.env,
          preserveEnv,
          command: values.command,
          noCache: values["no-cache"],
          refresh: values.refresh,
          noStale: values["no-stale"],
        },
        child,
      );
    }

    case "check": {
      const { values, positionals } = parseCommand(own, { ...TARGET_OPTIONS, "names-only": { type: "boolean" } });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) {
        throw new CliError("usage: hush check [-p project] [-e env] [--names-only]", EXIT.usage);
      }
      return await check({ ...values, namesOnly: values["names-only"] });
    }

    case "pull": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        format: { type: "string" },
        out: { type: "string", short: "o" },
        "add-gitignore": { type: "boolean" },
        force: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) {
        throw new CliError(
          "usage: hush pull [-p project] [-e env] [--format dotenv|shell|json] [-o FILE] [--add-gitignore] [--force]",
          EXIT.usage,
        );
      }
      return await pull({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        format: values.format,
        out: values.out,
        addGitignore: values["add-gitignore"],
        force: values.force,
      });
    }

    case "push": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        target: { type: "string" },
        "vercel-project": { type: "string" },
        "vercel-team": { type: "string" },
        only: { type: "string" },
        "dry-run": { type: "boolean" },
        yes: { type: "boolean", short: "y" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2 || positionals[1] !== "vercel") throw new CliError(PUSH_USAGE, EXIT.usage);
      return await pushVercel({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        target: values.target,
        vercelProject: values["vercel-project"],
        vercelTeam: values["vercel-team"],
        only: values.only,
        dryRun: values["dry-run"],
        yes: values.yes,
      });
    }

    case "ls": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        reveal: { type: "boolean" },
        json: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1)
        throw new CliError("usage: hush ls [-p project] [-e env] [--reveal] [--json]", EXIT.usage);
      return await ls({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        reveal: values.reveal,
        json: values.json,
      });
    }

    case "get": {
      const { values, positionals } = parseCommand(own, TARGET_OPTIONS);
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) throw new CliError("usage: hush get <KEY> [-p project] [-e env]", EXIT.usage);
      return await get({ api: values.api, org: values.org, project: values.project, env: values.env }, positionals[1]);
    }

    case "set": {
      const { values, positionals } = parseCommand(own, TARGET_OPTIONS);
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) {
        throw new CliError("usage: hush set <KEY> | <KEY=VALUE> [-p project] [-e env]", EXIT.usage);
      }
      return await set({ api: values.api, org: values.org, project: values.project, env: values.env }, positionals[1]);
    }

    case "rm": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        yes: { type: "boolean", short: "y" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) {
        throw new CliError("usage: hush rm <KEY> [-y] [-p project] [-e env]", EXIT.usage);
      }
      return await rm(
        { api: values.api, org: values.org, project: values.project, env: values.env, yes: values.yes },
        positionals[1],
      );
    }

    case "import": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        overwrite: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) {
        throw new CliError("usage: hush import <FILE> [--overwrite] [-p project] [-e env]", EXIT.usage);
      }
      return await importSecrets(
        { api: values.api, org: values.org, project: values.project, env: values.env, overwrite: values.overwrite },
        positionals[1],
      );
    }

    case "token": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        name: { type: "string" },
        "read-only": { type: "boolean" },
        "expires-days": { type: "string" },
        "expires-hours": { type: "string" },
        "no-expiry": { type: "boolean" },
        json: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      const sub = positionals[1];
      if (sub === "create") {
        if (positionals.length > 2) {
          throw new CliError(
            "usage: hush token create --name <N> [-p P] [-e E] [--read-only] [--expires-hours H | --expires-days D | --no-expiry]",
            EXIT.usage,
          );
        }
        return await tokenCreate({
          api: values.api,
          org: values.org,
          name: values.name,
          project: values.project,
          env: values.env,
          readOnly: values["read-only"],
          expiresDays: values["expires-days"],
          expiresHours: values["expires-hours"],
          noExpiry: values["no-expiry"],
        });
      }
      if (sub === "ls") {
        if (positionals.length > 2) throw new CliError("usage: hush token ls [--json]", EXIT.usage);
        return await tokenLs({ api: values.api, org: values.org, json: values.json });
      }
      if (sub === "revoke") {
        if (positionals.length !== 3) throw new CliError("usage: hush token revoke <ID>", EXIT.usage);
        return await tokenRevoke({ api: values.api, org: values.org }, positionals[2]);
      }
      throw new CliError("usage: hush token <create|ls|revoke> ...", EXIT.usage);
    }

    case "cache": {
      const { values, positionals } = parseCommand(own, BASE_OPTIONS);
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals[1] === "clear" && positionals.length === 2) {
        return await cacheClear();
      }
      throw new CliError("usage: hush cache clear", EXIT.usage);
    }

    default:
      throw new CliError(`unknown command: ${cmd} (see hush --help)`, EXIT.usage);
  }
}

async function start() {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    if (e instanceof CliError) {
      process.stderr.write(`hush: ${e.message}\n`);
      process.exitCode = e.exitCode;
    } else if (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS")) {
      process.stderr.write(`hush: ${e.message}\n`);
      process.exitCode = EXIT.usage;
    } else {
      process.stderr.write(`hush: ${e instanceof Error ? e.message : String(e)}\n`);
      process.exitCode = EXIT.general;
    }
  }
}

void start();
