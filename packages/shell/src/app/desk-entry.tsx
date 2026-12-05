/* @refresh reload */
// La entrada de la ventana Tauri (`apps/desktop/index.html`): la web importa `main` sin montar y llama a `mountApp` con la sesión lista.
import { mountApp } from "./main";

void mountApp();
