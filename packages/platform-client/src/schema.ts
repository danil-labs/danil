/**
 * Validadores ligeros tipados para respuestas JSON del plano de control y Treasury.
 * Sustituyen el runtime de `zod` en el camino crítico pre-login (`workos-*.js`) manteniendo
 * la verificación en compilación (`Infer<S>`) y el mismo contrato en ejecución (rechazo estricto
 * de tipos/formatos y descarte de claves desconocidas en objetos).
 */

export type Schema<T> = { readonly parse: (value: unknown, path?: string) => T };
export type Infer<S extends Schema<unknown>> = S extends Schema<infer T> ? T : never;

export class SchemaError extends Error {
  readonly path: string;
  constructor(path: string, expected: string) {
    super(`Invalid ${path || "value"}: expected ${expected}`);
    this.name = "SchemaError";
    this.path = path;
  }
}

function fail(path: string, expected: string): never {
  throw new SchemaError(path, expected);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function string(checks?: { regex?: RegExp; minLength?: number; startsWith?: string; url?: boolean }): Schema<string> {
  return {
    parse(value, path = "") {
      if (typeof value !== "string") fail(path, "string");
      if (checks?.minLength !== undefined && value.length < checks.minLength) fail(path, `string(min ${checks.minLength})`);
      if (checks?.startsWith !== undefined && !value.startsWith(checks.startsWith)) fail(path, `string(startsWith ${checks.startsWith})`);
      if (checks?.regex && !checks.regex.test(value)) fail(path, `string(${checks.regex})`);
      if (checks?.url) {
        try {
          new URL(value);
        } catch {
          fail(path, "url");
        }
      }
      return value;
    },
  };
}

export function number(checks?: { int?: boolean; nonnegative?: boolean }): Schema<number> {
  return {
    parse(value, path = "") {
      if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "number");
      if (checks?.int && !Number.isInteger(value)) fail(path, "integer");
      if (checks?.nonnegative && value < 0) fail(path, "nonnegative number");
      return value;
    },
  };
}

export function boolean(): Schema<boolean> {
  return {
    parse(value, path = "") {
      if (typeof value !== "boolean") fail(path, "boolean");
      return value;
    },
  };
}

export function unknown(): Schema<unknown> {
  return { parse: (value) => value };
}

export function never(): Schema<never> {
  return { parse: (_value, path = "") => fail(path, "never") };
}

export function literal<const T extends string | number | boolean>(expected: T): Schema<T> {
  return {
    parse(value, path = "") {
      if (value !== expected) fail(path, `literal(${String(expected)})`);
      return value as T;
    },
  };
}

export function enumOf<const T extends readonly [string, ...string[]]>(values: T): Schema<T[number]> {
  const allowed = new Set<string>(values);
  return {
    parse(value, path = "") {
      if (typeof value !== "string" || !allowed.has(value)) fail(path, `enum(${values.join("|")})`);
      return value as T[number];
    },
  };
}

export function array<T>(item: Schema<T>): Schema<T[]> {
  return {
    parse(value, path = "") {
      if (!Array.isArray(value)) fail(path, "array");
      return value.map((entry, index) => item.parse(entry, `${path}[${index}]`));
    },
  };
}

export function record<T>(valueSchema: Schema<T>): Schema<Record<string, T>> {
  return {
    parse(value, path = "") {
      if (!isRecord(value)) fail(path, "record");
      const out: Record<string, T> = {};
      for (const [k, v] of Object.entries(value)) out[k] = valueSchema.parse(v, path ? `${path}.${k}` : k);
      return out;
    },
  };
}

type Shape = Record<string, Schema<unknown>>;
type OptionalKeys<S extends Shape> = { [K in keyof S]: undefined extends Infer<S[K]> ? K : never }[keyof S];
type RequiredKeys<S extends Shape> = Exclude<keyof S, OptionalKeys<S>>;
type Flatten<T> = { [K in keyof T]: T[K] } & {};
type ObjectOutput<S extends Shape> = Flatten<
  { [K in RequiredKeys<S>]: Infer<S[K]> } & { [K in OptionalKeys<S>]?: Infer<S[K]> }
>;

export function object<S extends Shape>(shape: S): Schema<ObjectOutput<S>> {
  const entries = Object.entries(shape);
  return {
    parse(value, path = "") {
      if (!isRecord(value)) fail(path, "object");
      const out: Record<string, unknown> = {};
      for (const [k, schema] of entries) {
        const has = Object.prototype.hasOwnProperty.call(value, k);
        const parsed = schema.parse(has ? value[k] : undefined, path ? `${path}.${k}` : k);
        if (parsed !== undefined || has) out[k] = parsed;
      }
      return out as ObjectOutput<S>;
    },
  };
}

export function optional<T>(inner: Schema<T>): Schema<T | undefined> {
  return { parse: (value, path = "") => (value === undefined ? undefined : inner.parse(value, path)) };
}

export function nullable<T>(inner: Schema<T>): Schema<T | null> {
  return { parse: (value, path = "") => (value === null ? null : inner.parse(value, path)) };
}

export function nullish<T>(inner: Schema<T>): Schema<T | null | undefined> {
  return { parse: (value, path = "") => (value === undefined || value === null ? value : inner.parse(value, path)) };
}

export function catchFallback<T, F>(inner: Schema<T>, fallback: F): Schema<T | F> {
  return {
    parse(value, path = "") {
      try {
        return inner.parse(value, path);
      } catch {
        return fallback;
      }
    },
  };
}

export function union<A, B>(first: Schema<A>, second: Schema<B>): Schema<A | B> {
  return {
    parse(value, path = "") {
      try {
        return first.parse(value, path);
      } catch {
        return second.parse(value, path);
      }
    },
  };
}
