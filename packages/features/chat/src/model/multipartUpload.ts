/**
 * El orquestador de partes vive en `platform-client` (lo usan la subida de
 * adjuntos y las descargas sin tope de artefactos y del árbol): aquí solo se
 * reexporta para quien ya lo importaba desde chat.
 */
export * from "../../../../platform-client/src/multipartUpload.ts";
