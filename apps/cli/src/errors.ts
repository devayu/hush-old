/** D3 exit codes. */
export const EXIT = {
  ok: 0,
  general: 1,
  usage: 2,
  auth: 3,
  network: 4,
  prodUnreachable: 5,
  commandNotFound: 127,
} as const;

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT.general,
  ) {
    super(message);
    this.name = "CliError";
  }
}
