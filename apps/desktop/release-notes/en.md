Danil 0.3.8 updates the local engine to keep memory usage steady and preserve background work, moves Windows installs to a clean `Danil` folder with automatic migration, and improves plugin setup in Settings.

- **Leaner, steadier local engine (`0.3.1`).** Caps memory growth during long sessions and delivers new messages without interrupting active background tasks.
- **Clean Windows installation under `Danil`.** Fresh installs use `%LOCALAPPDATA%\Danil`, and existing users migrate sessions, keychain entries, and autostart automatically with rollback safety.
- **Plugins in Settings.** Connects integrations using their manifest OAuth flow in Settings › Plugins without unnecessary manual API key prompts.
- **Cleaner installers.** Ships clean `Danil`-named installers for Windows and Linux.
