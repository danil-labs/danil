// The web entry in small (`apps/desktop/src/web/bootstrap.ts`): the guard before the first chunk, then the app.
import { watchChunkErrors } from "../../../../../packages/shell/src/web/chunk-reload";

watchChunkErrors(window, import.meta.url);
void import("./app").then(app => app.start());
