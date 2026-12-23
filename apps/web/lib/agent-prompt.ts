import { DEFAULT_API_URL, SITE_URL } from "@hush/shared";

/** What people paste into a coding agent. Shown on /agents, served as text at /agents.md and copied on the Tokens page. */
export const prompt = `Set up hush in this project, so the app gets its secrets from hush instead of a .env file. hush keeps secrets encrypted and hands them to a command as environment variables when it runs.

Rules, now and in later sessions:
- Never print, log or read a secret value. Don't use \`hush get\`, \`hush pull\` or \`hush ls --reveal\`. Don't open .env files that hold real values. Don't run \`env\` or \`printenv\` through \`hush run\`.
- Never ask me to paste a secret or a hush token into this chat. When you need one, tell me what to do and wait.
- Use the dev environment only, unless I ask for another one.
- Don't change or delete my .env files without asking.

Steps:
1. Run \`hush --version\`. If it isn't installed, run \`curl -fsSL ${SITE_URL}/install | sh\`. It needs macOS, Linux or WSL, and Node.js 20 or newer. If the command still isn't found, use \`~/.local/bin/hush\`.
2. List the variables this app needs. Search the code for where it reads them, such as process.env, and read .env.example if there is one. To see the names in a real .env without its values, run:
   sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Z_][A-Z0-9_]*)=.*/\\2/p' .env
3. Run \`hush whoami\`. If I'm not signed in, ask me to do this, then wait:
   - Sign in or create an account at ${SITE_URL}
   - Create a project for this app and add the values to its dev environment. Import .env adds a whole file at once.
   - On the Tokens page, create a Read only token for this project and the dev environment.
   - Run \`hush login\` in my own terminal and paste the token there.
   If I'm signed in but the token is limited to another project, stop and tell me. Signing in again replaces the token this computer uses.
4. If there is no .hush.json, ask me for the project's name in hush and run \`hush init -p <project> -e dev\` in the app's folder. Always pass -p. The file holds no secrets, so it can be committed.
5. Run \`hush ls\`. It prints names, not values. Compare it with your list and ask me to add what is missing in the dashboard. Don't make up values.
6. Put \`hush run --\` in front of the command that starts the app for development, for example \`hush run -- npm run dev\`. If you change a script, change only the development one. Leave build, production and deploy scripts alone.
7. Start the app that way and check that it works.
8. Add this to AGENTS.md, CLAUDE.md or the file you read for project instructions:

   ## Secrets
   Secrets live in hush, not in .env files.
   \`hush run -- <command>\` starts the app with them. \`hush ls\` lists the names. Never print, log or read a value.
   When the code needs a new secret, ask me to add it in the hush dashboard.

When you're done, tell me what you changed, how to start the app, and which secrets are still missing.
`;

/** The same prompt with what the Tokens page already knows, so the agent has less to ask. */
export function promptFor({ apiUrl, project, env }: { apiUrl: string; project?: string | null; env?: string | null }) {
  const known: string[] = [];
  if (project) known.push(`The project's name in hush is \`${project}\`. I have a token for it.`);
  if (env && env !== "dev") known.push(`That token only opens \`${env}\`, so use \`${env}\` where the steps say dev.`);
  if (apiUrl !== DEFAULT_API_URL) {
    known.push(
      `I use my own copy of hush. Add \`--api ${apiUrl}\` to \`hush login\`, \`hush whoami\` and \`hush init\`.`,
    );
  }
  return known.length ? `${prompt}\nAbout my setup:\n${known.map((line) => `- ${line}`).join("\n")}\n` : prompt;
}
