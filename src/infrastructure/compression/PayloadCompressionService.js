/**
 * ============================================================================
 * Servicio de Infraestructura: PayloadCompressionService.js
 * Capa: Infrastructure / Compression
 * Descripción:
 *   Motor de compresión y descompresión sin pérdida basado en el algoritmo LZW
 *   (`lz-string`) para reducir hasta en un ~88% el peso de los payloads JSON de
 *   Sprints, filas sanitizadas de ClickUp y catálogos analíticos de EPIC.
 *
 *   Propósito Arquitectónico y Reglas de Negocio:
 *   1. `compressForFirestore(dataObject)` / `decompressFromFirestore(payloadBase64)`:
 *      Serializa el grafo JSON y lo codifica en Base64 seguro para transporte
 *      HTTP/REST hacia Google Cloud Firestore (`LZString.compressToBase64`),
 *      verificando el límite físico de `1 MiB` (`1,048,576 bytes`) por documento
 *      y calculando telemetría exacta de ahorro (`savedPercent`, `compressionRatioPercent`,
 *      `rawBytes`, `compressedBytes`, `savedBytes`).
 *   2. `compressForLocalCache(dataObject)` / `decompressFromLocalCache(utf16String)`:
 *      Codifica en UTF-16 compacto (`LZString.compressToUTF16`), aprovechando que
 *      los motores JavaScript almacenan cadenas en unidades de 16 bits (`15 bits`
 *      útiles por carácter frente a `6 bits` de Base64), maximizando la cuota de
 *      `localStorage` para hidratación local en `0ms` sin bloquear el hilo principal.
 *      NOTA CRÍTICA: Jamás aplicar `.trim()` sobre cadenas UTF-16 de `lz-string`,
 *      ya que ciertos puntos de código comprimidos coinciden con espacios Unicode.
 * ============================================================================
 */

import LZStringPkg from 'lz-string'

/**
 * Resolución interoperable ESM / CJS / UMD para Vite, Rollup, Web Workers y Node.js.
 */
const LZString = LZStringPkg?.compressToBase64
  ? LZStringPkg
  : LZStringPkg?.default

/**
 * Límite máximo físico por documento en Google Cloud Firestore (`1 MiB = 1,048,576 bytes`).
 */
export const FIRESTORE_MAX_DOCUMENT_BYTES = 1_048_576

/**
 * Umbral preventivo de seguridad (`900 KB = 921,600 bytes`) para reservar margen
 * suficiente a índices y campos hermanos del documento en Cloud Firestore.
 */
export const FIRESTORE_SAFE_PAYLOAD_BYTES = 921_600

/**
 * Mide de forma exacta e isomórfica el tamaño en bytes UTF-8 de una cadena.
 *
 * @param {string} str - Cadena a medir
 * @returns {number} Cantidad exacta de bytes UTF-8
 */
export function measureUtf8Bytes(str) {
  if (!str || typeof str !== 'string') return 0
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength
  }
  return encodeURIComponent(str).replace(/%[0-9A-F]{2}/gi, 'X').length
}

/**
 * 1. Serializa y comprime un objeto en Base64 (`LZString.compressToBase64(JSON.stringify(dataObject))`)
 *    para su persistencia en Google Cloud Firestore, adjuntando telemetría detallada
 *    del porcentaje ahorrado y validación contra el límite de `1 MiB`.
 *
 * @param {unknown} dataObject - Objeto o arreglo JSON serializable del Sprint
 * @returns {{
 *   payloadBase64: string,
 *   savedPercent: number,
 *   telemetry: Readonly<{
 *     rawBytes: number,
 *     compressedBytes: number,
 *     savedBytes: number,
 *     savedPercent: number,
 *     compressionRatioPercent: number,
 *     withinFirestoreLimit: boolean,
 *     withinSafeThreshold: boolean,
 *     encoding: 'lz-base64',
 *     compressedAt: string
 *   }>
 * }} Paquete comprimido en Base64 y telemetría del porcentaje ahorrado
 * @throws {Error} Si `dataObject` es nulo/indefinido o no es serializable a JSON
 */
export function compressForFirestore(dataObject) {
  if (dataObject === undefined || dataObject === null) {
    throw new Error(
      'PayloadCompressionService: No se puede comprimir un objeto nulo o indefinido para Firestore.'
    )
  }

  const rawJson = JSON.stringify(dataObject)
  if (typeof rawJson !== 'string') {
    throw new Error(
      'PayloadCompressionService: El dato proporcionado no produjo una cadena JSON válida.'
    )
  }

  const rawBytes = measureUtf8Bytes(rawJson)
  const payloadBase64 = LZString.compressToBase64(rawJson)
  const compressedBytes = measureUtf8Bytes(payloadBase64)

  const savedBytes = Math.max(0, rawBytes - compressedBytes)
  const savedPercent =
    rawBytes > 0 ? Number(((savedBytes / rawBytes) * 100).toFixed(2)) : 0

  const telemetry = Object.freeze({
    rawBytes,
    compressedBytes,
    savedBytes,
    savedPercent,
    compressionRatioPercent: savedPercent,
    withinFirestoreLimit: compressedBytes < FIRESTORE_MAX_DOCUMENT_BYTES,
    withinSafeThreshold: compressedBytes <= FIRESTORE_SAFE_PAYLOAD_BYTES,
    encoding: 'lz-base64',
    compressedAt: new Date().toISOString(),
  })

  const packet = {
    payloadBase64,
    savedPercent,
    telemetry,
  }

  Object.defineProperty(packet, 'toString', {
    value: () => payloadBase64,
    enumerable: false,
  })

  return packet
}

/**
 * 2. Descomprime y parsea un payload Base64 recuperado desde Cloud Firestore
 *    (`JSON.parse(LZString.decompressFromBase64(payloadBase64))`).
 *    Soporta recibir tanto la cadena Base64 directa como el paquete `{ payloadBase64, telemetry }`.
 *
 * @param {string|{ payloadBase64?: string }|null|undefined} payloadBase64 - Cadena Base64 o paquete comprimido
 * @returns {any|null} Estructura JavaScript reconstruida o `null` si la entrada está vacía
 * @throws {Error} Si la trama Base64 está corrupta o el contenido descomprimido no es JSON válido
 */
export function decompressFromFirestore(payloadBase64) {
  if (payloadBase64 === null || payloadBase64 === undefined || payloadBase64 === '') {
    return null
  }

  const base64String =
    typeof payloadBase64 === 'object' && typeof payloadBase64.payloadBase64 === 'string'
      ? payloadBase64.payloadBase64.trim()
      : typeof payloadBase64 === 'string'
        ? payloadBase64.trim()
        : ''

  if (!base64String) {
    return null
  }

  const decompressedJson = LZString.decompressFromBase64(base64String)
  if (decompressedJson === null || decompressedJson === undefined || decompressedJson === '') {
    throw new Error(
      'PayloadCompressionService: Falló la descompresión Base64 desde Firestore (payload corrupto o incompatible).'
    )
  }

  try {
    return JSON.parse(decompressedJson)
  } catch (parseError) {
    throw new Error(
      `PayloadCompressionService: El contenido descomprimido desde Firestore no es JSON válido (${parseError.message}).`
    )
  }
}

/**
 * 3. Serializa y comprime un objeto en UTF-16 (`LZString.compressToUTF16(JSON.stringify(dataObject))`)
 *    optimizado para caché instantánea (`0ms`) en `localStorage` del navegador.
 *
 * @param {unknown} dataObject - Objeto o arreglo JSON serializable a guardar en caché local
 * @returns {string} Cadena comprimida en formato UTF-16 de alta densidad
 * @throws {Error} Si `dataObject` es nulo/indefinido o no es serializable
 */
export function compressForLocalCache(dataObject) {
  if (dataObject === undefined || dataObject === null) {
    throw new Error(
      'PayloadCompressionService: No se puede comprimir un objeto nulo o indefinido para caché local.'
    )
  }

  const rawJson = JSON.stringify(dataObject)
  if (typeof rawJson !== 'string') {
    throw new Error(
      'PayloadCompressionService: El dato proporcionado no pudo serializarse a JSON para caché local.'
    )
  }

  return LZString.compressToUTF16(rawJson)
}

/**
 * 4. Descomprime y reconstruye un objeto JavaScript desde una cadena UTF-16 almacenada
 *    en caché local (`JSON.parse(LZString.decompressFromUTF16(utf16String))`).
 *    IMPORTANTE: No aplica `.trim()` sobre `utf16String` para no alterar code units válidos de LZW.
 *
 * @param {string|null|undefined} utf16String - Cadena UTF-16 producida por `compressForLocalCache`
 * @returns {any|null} Objeto JavaScript hidratado o `null` si la entrada es nula o vacía
 * @throws {Error} Si la cadena UTF-16 está corrupta o no contiene JSON válido
 */
export function decompressFromLocalCache(utf16String) {
  if (utf16String === null || utf16String === undefined || utf16String === '') {
    return null
  }

  if (typeof utf16String !== 'string') {
    throw new Error(
      'PayloadCompressionService: Se esperaba una cadena UTF-16 válida para descomprimir desde caché local.'
    )
  }

  const decompressedJson = LZString.decompressFromUTF16(utf16String)
  if (decompressedJson === null || decompressedJson === undefined || decompressedJson === '') {
    throw new Error(
      'PayloadCompressionService: Falló la descompresión UTF-16 desde caché local (datos corruptos o truncados).'
    )
  }

  try {
    return JSON.parse(decompressedJson)
  } catch (parseError) {
    throw new Error(
      `PayloadCompressionService: JSON inválido al hidratar desde caché local (${parseError.message}).`
    )
  }
}

/**
 * Fachada inmutable del servicio de compresión para inyección en Web Workers,
 * Repositorios y Stores reactivos de Pinia (`shallowRef`).
 */
export const PayloadCompressionService = Object.freeze({
  FIRESTORE_MAX_DOCUMENT_BYTES,
  FIRESTORE_SAFE_PAYLOAD_BYTES,
  measureUtf8Bytes,
  compressForFirestore,
  decompressFromFirestore,
  compressForLocalCache,
  decompressFromLocalCache,
})
