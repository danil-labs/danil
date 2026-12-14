/**
 * Verificación minisign en modo hashed (BLAKE2b-512 + Ed25519) con `node:crypto`.
 * Valida la firma del contenido (línea 2 del `.sig`) y la firma global del
 * comentario de confianza con el nombre del artefacto (línea 4) contra la clave
 * pública de `src-tauri/tauri.conf.json`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function ed25519PublicKey(raw32) {
  const der = Buffer.concat([ED25519_SPKI_PREFIX, raw32]);
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

// Recibe el bloque base64 tal cual está en tauri.conf.json (pubkey).
export function parsePublicKey(pubkeyB64) {
  const text = Buffer.from(pubkeyB64, 'base64').toString('utf8');
  const line = text.trim().split('\n')[1]?.trim();
  if (!line) throw new Error('clave pública minisign malformada');
  const raw = Buffer.from(line, 'base64');
  if (raw.length !== 42) throw new Error('clave pública minisign con tamaño inesperado');
  return {
    algorithm: raw.subarray(0, 2).toString('ascii'),
    keyId: raw.subarray(2, 10),
    key: raw.subarray(10, 42),
  };
}

// Recibe el contenido del archivo .sig (base64 de las 4 líneas), tal cual viene
// en el campo `signature` de latest.json o en el .sig subido a la release.
export function parseSignature(sigFileB64) {
  const text = Buffer.from(sigFileB64.trim(), 'base64').toString('utf8');
  const lines = text.split('\n');
  if (lines.length < 4) throw new Error('firma minisign malformada');
  const sigBytes = Buffer.from(lines[1].trim(), 'base64');
  if (sigBytes.length !== 74) throw new Error('firma minisign con tamaño inesperado');
  const trustedComment = lines[2].replace(/^trusted comment: /, '');
  // El nombre termina en el primer espacio o tabulador: lo que siga es otro campo.
  const fileMatch = trustedComment.match(/file:(\S+)/);
  return {
    algorithm: sigBytes.subarray(0, 2).toString('ascii'), // "ED" = hashed, "Ed" = legacy
    keyId: sigBytes.subarray(2, 10),
    signature: sigBytes.subarray(10, 74),
    trustedComment,
    signedFileName: fileMatch ? fileMatch[1].trim() : null,
    globalSignature: Buffer.from(lines[3].trim(), 'base64'),
  };
}

async function blake2b512File(filePath) {
  const hash = crypto.createHash('blake2b512');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest();
}

// Verifica un archivo contra una firma minisign con una clave pública.
// Lanza Error (con motivo concreto) si algo no cuadra. No devuelve booleano:
// el llamador debe abortar ante cualquier excepción.
export async function verifyFile({ filePath, sigFileB64, publicKeyB64, expectedFileName }) {
  const pub = parsePublicKey(publicKeyB64);
  const sig = parseSignature(sigFileB64);

  if (!pub.keyId.equals(sig.keyId)) {
    throw new Error(`la firma fue hecha con otra clave (keyId ${sig.keyId.toString('hex')} != ${pub.keyId.toString('hex')})`);
  }
  if (sig.algorithm !== 'ED') {
    throw new Error(`algoritmo de firma inesperado "${sig.algorithm}" (se esperaba "ED", minisign hashed)`);
  }
  if (expectedFileName && sig.signedFileName && sig.signedFileName !== expectedFileName) {
    throw new Error(`la firma es para "${sig.signedFileName}", no para "${expectedFileName}"`);
  }

  const pubKeyObj = ed25519PublicKey(pub.key);

  // 1) Firma del contenido: Ed25519 sobre el hash BLAKE2b-512 del archivo.
  const digest = await blake2b512File(filePath);
  const contentOk = crypto.verify(null, digest, pubKeyObj, sig.signature);
  if (!contentOk) throw new Error('la firma del contenido no valida (archivo alterado o firma incorrecta)');

  // 2) Firma global: Ed25519 sobre (firma || comentario de confianza).
  const globalMsg = Buffer.concat([sig.signature, Buffer.from(sig.trustedComment, 'utf8')]);
  const globalOk = crypto.verify(null, globalMsg, pubKeyObj, sig.globalSignature);
  if (!globalOk) throw new Error('la firma del comentario de confianza no valida');

  return {
    keyId: pub.keyId.toString('hex'),
    signedFileName: sig.signedFileName,
    trustedComment: sig.trustedComment,
  };
}
