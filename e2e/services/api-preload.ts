/**
 * Loaded into the API before its own code. The services it calls have fixed addresses, so the requests are sent
 * there from here instead of adding test settings to the product. Anything unknown is refused: a run never reaches the internet.
 */
const outside = process.env.E2E_OUTSIDE_URL;
const real = globalThis.fetch;

globalThis.fetch = Object.assign(
  async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "127.0.0.1") return real(input, init);
    const target = `${outside}/${url.hostname}${url.pathname}${url.search}`;
    return real(input instanceof Request ? new Request(target, input) : target, init);
  },
  { preconnect: real.preconnect },
);
