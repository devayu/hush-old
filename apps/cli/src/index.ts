#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { init } from "./commands/init";
import { login } from "./commands/login";
import { run } from "./commands/run";
import { CliError, EXIT } from "./errors";
import { VERSION } from "./http";

const HELP = `quickie ${VERSION} - developer secrets

usage:
  quickie login [--api URL]                       store an API token (read from stdin or a hidden prompt)
  quickie init -p <project> [-e <env>] [--org O]  write .quickie.json (no secrets)
  quickie run [-p P] [-e E] [--org O] -- <cmd>    run <cmd> with the environment's secrets injected

options:
  -h, --help       show this help
  -v, --version    print the version
`;

async function main(argv: string[]): Promise<number> {
  const dash = argv.indexOf("--");
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const child = dash === -1 ? [] : argv.slice(dash + 1);

  const { values, positionals } = parseArgs({
    args: own,
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      api: { type: "string" },
      org: { type: "string" },
      project: { type: "string", short: "p" },
      env: { type: "string", short: "e" },
      force: { type: "boolean" },
    },
  });

  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const [cmd] = positionals;
  if (values.help || !cmd) {
    process.stdout.write(HELP);
    return cmd || values.help ? 0 : EXIT.usage;
  }

  switch (cmd) {
    case "login":
      return await login({ api: values.api });
    case "init":
      return await init({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        force: values.force,
      });
    case "run":
      if (dash === -1)
        throw new CliError("usage: quickie run [-p project] [-e env] -- <command> [args...]", EXIT.usage);
      return await run({ api: values.api, org: values.org, project: values.project, env: values.env }, child);
    default:
      throw new CliError(`unknown command: ${cmd} (see quickie --help)`, EXIT.usage);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof CliError) {
    process.stderr.write(`quickie: ${e.message}\n`);
    process.exitCode = e.exitCode;
  } else if (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS")) {
    process.stderr.write(`quickie: ${e.message}\n`);
    process.exitCode = EXIT.usage;
  } else {
    process.stderr.write(`quickie: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = EXIT.general;
  }
}
