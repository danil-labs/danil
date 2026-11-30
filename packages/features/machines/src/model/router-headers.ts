type Options = { headers?: HeadersInit } | undefined;

export function headerOf(options: Options, name: string): string | null {
  try {
    return new Headers(options?.headers).get(name) || null;
  } catch {
    return null;
  }
}

/** Las opciones con `name` fijado en `value`, aunque ya trajeran otro. */
export function withHeader(options: Options, name: string, value: string): Options {
  const headers = new Headers(options?.headers);
  headers.set(name, value);
  return { ...options, headers: Object.fromEntries(headers.entries()) };
}

export function withoutHeader(options: Options, name: string): Options {
  if (!options?.headers) return options;
  const headers = new Headers(options.headers);
  headers.delete(name);
  return { ...options, headers: Object.fromEntries(headers.entries()) };
}

