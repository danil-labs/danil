// `packages/ui` lee `import.meta.env?.DEV` (Vite); en Expo no existe y el encadenamiento
// opcional lo vuelve `undefined`. Esto solo le da el tipo a Móvil.
interface ImportMeta {
  readonly env?: { readonly DEV?: boolean };
}
