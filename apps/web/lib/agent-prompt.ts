import { DEFAULT_API_URL, SITE_URL } from "@hush/shared";

/** What people paste into a coding agent. Shown on /agents, served as text at /agents.md and copied in the dashboard. */
export const prompt = `Set up hush in this project, so the app gets its secrets from hush instead of a .env file. hush keeps secrets encrypted and hands them to a command as environment variables when it runs.

Rules, now and in later sessions:
- Never print, log or read a secret value. Don't use \`hush get\`, \`hush pull\` or \`hush ls --reveal\`. Don't open .env files that hold real values. Don't run \`env\` or \`printenv\` through \`hush run\`.
- Never ask me to paste a secret or a hush token into this chat. When you need one, tell me what to do and wait.
- I approve sign-ins myself. Never open or answer hush's sign-in page for me.
- Use the dev environment only, unless I ask for another one.
- Don't change or delete my .env files.

Steps:
1. Run \`hush --version\`. If it isn't installed, run \`curl -fsSL ${SITE_URL}/install | sh\`. It needs macOS, Linux or WSL, and Node.js 20 or newer. If the command still isn't found, use \`~/.local/bin/hush\`.
2. Run \`hush whoami\`. If I'm not signed in, run \`hush login < /dev/null\`. It opens a page in my browser, prints a code and waits up to 10 minutes, so run it in the background if you can't see output before a command ends. Tell me the code and ask me to approve the page if it shows the same one.
3. In the app's folder, run \`hush up < /dev/null\`. It shows which project and env files it would bring in, with the number of keys and no values. If there is something new it stops there: show me the list, and after I agree run \`hush up -y\`. That saves the keys in hush and writes .hush.json, which holds no secrets and can be committed. If hush already has a project with this name, ask me whether it is this one.
4. Run \`hush check\`. It lists keys the code reads that hush doesn't have. Ask me to add them in the dashboard. Don't make up values.
5. Put \`hush run --\` in front of the command that starts the app for development, for example \`hush run -- npm run dev\`. If you change a script, change only the development one. Leave build, production and deploy scripts alone.
6. Start the app that way and check that it works.
7. Add this to AGENTS.md, CLAUDE.md or the file you read for project instructions:

   ## Secrets
   Secrets live in hush, not in .env files.
   \`hush run -- <command>\` starts the app with them. \`hush ls\` lists the names, \`hush check\` finds missing ones. Never print, log or read a value.
   When the code needs a new secret, ask me to add it in the hush dashboard.

When you're done, tell me what you changed, how to start the app, and which secrets are still missing.
`;

/** The same prompt with what the dashboard already knows, so the agent has less to ask. */
export function promptFor({ apiUrl, project, env }: { apiUrl: string; project?: string; env?: string }) {
  const known: string[] = [];
  if (project) {
    known.push(
      `This project may already be in hush as \`${project}\`. If so and there is no .hush.json yet, run \`hush init -p ${project} -e ${env ?? "dev"}\` before step 3.`,
    );
  }
  if (env && env !== "dev") known.push(`Its keys are in \`${env}\`, so use \`${env}\` where the steps say dev.`);
  if (apiUrl !== DEFAULT_API_URL) {
    known.push(
      `I use my own copy of hush. Add \`--api ${apiUrl}\` to \`hush login\`, \`hush whoami\`, \`hush init\` and \`hush up\`.`,
    );
  }
  return known.length ? `${prompt}\nAbout my setup:\n${known.map((line) => `- ${line}`).join("\n")}\n` : prompt;
}
