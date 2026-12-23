type Options = { headers?: HeadersInit } | undefined;

/** Una lectura que contesta el motor mismo (`Fleet.readLive`): la pide quien va a escribir sobre lo leído. */
export const LIVE_READ = "x-danil-live";

export function headerOf(options: Options, name: string): string | null {
  try {
    return new Headers(options?.headers).get(name) || null;
  } catch {
    return null;
  }
}

export function withoutHeader(options: Options, name: string): Options {
  if (!options?.headers) return options;
  const headers = new Headers(options.headers);
  headers.delete(name);
  return { ...options, headers: Object.fromEntries(headers.entries()) };
}

