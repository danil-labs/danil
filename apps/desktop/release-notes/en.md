Danil 0.3.6 makes automatic permissions the default for new tasks, allows tasks to register workspace projects, and speeds up startup.

- **Automatic permissions by default.** New tasks start in automatic mode without extra confirmation steps. Split panes and mobile views now stay aligned with each task's effective permission mode.
- **Register projects from tasks.** Tasks running in automatic mode can register projects in your workspace with `danil project add`, with strict workspace and path boundaries.
- **Faster startup, fewer requests.** Danil loads only the active organization, keeps credits and workspace reads in cache, and renders your agent catalog immediately.
- **Updated bundled engine.** Bundles the latest local engine (`seldon-runtime`, `danil`, and `kn`) with improved temp-directory handling on macOS and `KN_HOME` propagation for isolated task processes.
