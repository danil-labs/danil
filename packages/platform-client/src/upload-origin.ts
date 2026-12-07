/**
 * El origen al que la ventana sube cada parte (`putUploadPart`): el bucket de
 * `workspaces` que firma las URLs (`TASK_UPLOADS_BUCKET` y `TASK_UPLOADS_REGION`
 * en su `wrangler.toml`), en la forma de host virtual que usa su `objectUrl`.
 *
 * La política de contenido de la web y de Desk lo deja salir por `connect-src`:
 * sin él el navegador corta el `PUT` antes de enviarlo (status 0, `part_put_0`).
 * Si `workspaces` cambia de bucket, cambia aquí, en la CSP de Desk y en la CORS
 * del bucket (`infra`) en el mismo tren.
 */
export const TASK_UPLOADS_ORIGIN = "https://danil-task-uploads-beta-692771913305.s3.us-east-1.amazonaws.com";
