/**
 * ============================================================================
 * Servicio de Infraestructura: PayloadCompressionService.js
 * Capa: Infrastructure / Compression
 * Descripción:
 *   Motor de compresión y descompresión sin pérdida basado en el algoritmo LZW
 *   (`lz-string`) para reducir hasta en un 88% el peso de los payloads JSON de
 *   Sprints y catálogos analíticos.
 *
 *   Propósito Arquitectónico:
 *   1. Persistencia Remota (Cloud Firestore):
 *      Codifica en Base64 seguro para transporte HTTP/JSON (`compressToBase64`),
 *      respetando el límite estricto de 1 MiB (1,048,576 bytes) por documento
 *      de Firestore y emitiendo telemetría exacta de ahorro de espacio.
 *   2. Persistencia Local Instantánea (`localStorage` / Caché 0ms):
 *      Codifica en UTF-16 (`compressToUTF16`), aprovechando que los motores JS
 *      almacenan cadenas internamente en unidades de 16 bits (15 bits útiles por
 *      carácter en lugar de 6 bits de Base64), maximizando la cuota de 5 MB del
 *      navegador para hidratación inmediata sin parpadeos.
 * ============================================================================
 */

import LZStringPkg from 'lz-string'

/**
 * Resolución interoperable ESM / UMD para entornos Vite, Rollup, Web Workers y Node.js.
 */
const LZString = LZStringPkg?.compressToBase64
  ? LZStringPkg
  : LZStringPkg?.default

/**
 * Límite máximo físico por documento en Google Cloud Firestore (1 MiB = 1,048,576 bytes).
 */
export const FIRESTORE_MAX_DOCUMENT_BYTES = 1_048_576

/**
 * Umbral preventivo de seguridad (900 KB) para dejar margen a metadatos e índices
 * del documento en Cloud Firestore.
 */
export const FIRESTORE_SAFE_PAYLOAD_BYTES = 921_600

/**
 * Calcula el peso real en bytes UTF-8 de una cadena de texto de forma isomórfica.
 *
 * @param {string} str - Cadena a medir
 * @returns {number} Tamaño exacto en bytes UTF-8
 */
export function measureUtf8Bytes(str) {
  if (!str || typeof str !== 'string') return 0
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength
  }
  // Fallback aritmético puro en caso de entorno restringido sin TextEncoder
  return unescape(encodeURIComponent(str)).length
}

/**
 * Serializa y comprime un objeto de datos en formato Base64 optimizado para
 * almacenamiento en documentos de Google Cloud Firestore, adjuntando telemetría
 * detallada del porcentaje de compresión y cumplimiento de cuota.
 *
 * @param {unknown} dataObject - Objeto o arreglo serializable con filas/métricas del Sprint
 * @returns {{
 *   payloadBase64: string,
 *   telemetry: {
 *     rawBytes: number,
 *     compressedBytes: number,
 *     savedBytes: number,
 *     compressionRatioPercent: number,
 *     withinFirestoreLimit: boolean,
 *     withinSafeThreshold: boolean,
 *     encoding: 'lz-base64',
 *     compressedAt: string
 *   }
 * }} Paquete comprimido en Base64 junto con su telemetría de ahorro
 * @throws {Error} Si el objeto es nulo/indefinido o no puede serializarse a JSON
 */
export function compressForFirestore(dataObject) {
  if (dataObject === undefined || dataObject === null) {
    throw new Error(
      'PayloadCompressionService: No se puede comprimir un objeto nulo o indefinido para Firestore.'
    )
  }

  const rawJson = JSON.stringify(dataObject)
  const rawBytes = measureUtf8Bytes(rawJson)

  const payloadBase64 = LZString.compressToBase64(rawJson)
  const compressedBytes = measureUtf8Bytes(payloadBase64)

  const savedBytes = Math.max(0, rawBytes - compressedBytes)
  const compressionRatioPercent =
    rawBytes > 0
      ? Number(((savedBytes / rawBytes) * 100).toFixed(2))
      : 0

  return {
    payloadBase64,
    telemetry: Object.freeze({
      rawBytes,
      compressedBytes,
      savedBytes,
      compressionRatioPercent,
      withinFirestoreLimit: compressedBytes < FIRESTORE_MAX_DOCUMENT_BYTES,
      withinSafeThreshold: compressedBytes <= FIRESTORE_SAFE_PAYLOAD_BYTES,
      encoding: 'lz-base64',
      compressedAt: new Date().toISOString(),
    }),
  }
}

/**
 * Descomprime y deserializa un payload Base64 recuperado desde Cloud Firestore.
 * Tolera recibir tanto la cadena Base64 directa como la envoltura completa
 * `{ payloadBase64, telemetry }` generada por `compressForFirestore`.
 *
 * @param {string|{ payloadBase64?: string }|null|undefined} payloadBase64 - Cadena Base64 o sobre comprimido
 * @returns {any|null} Objeto JavaScript reconstruido o `null` si la entrada está vacía
 * @throws {Error} Si la cadena Base64 está corrupta o el JSON resultante es inválido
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
  if (!decompressedJson) {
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
 * Serializa y comprime un objeto de datos en formato UTF-16 compacto (`compressToUTF16`)
 * diseñado específicamente para caché instantánea en `localStorage` del navegador.
 *
 * @param {unknown} dataObject - Objeto o arreglo serializable a almacenar en caché local
 * @returns {string} Cadena comprimida en codificación UTF-16 de alta densidad
 * @throws {Error} Si el objeto es nulo o indefinido
 */
export function compressForLocalCache(dataObject) {
  if (dataObject === undefined || dataObject === null) {
    throw new Error(
      'PayloadCompressionService: No se puede comprimir un objeto nulo o indefinido para caché local.'
    )
  }

  const rawJson = JSON.stringify(dataObject)
  return LZString.compressToUTF16(rawJson)
}

/**
 * Descomprime y reconstruye un objeto JavaScript desde una cadena UTF-16 almacenada
 * en la caché local (`localStorage`).
 *
 * @param {string|null|undefined} utf16String - Cadena comprimida con `compressToUTF16`
 * @returns {any|null} Objeto JavaScript hidratado o `null` si no existe caché previa
 * @throws {Error} Si la cadena UTF-16 está truncada/corrupta o no contiene JSON válido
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
  if (!decompressedJson) {
    throw new Error(
      'PayloadCompressionService: Falló la descompresión UTF-16 desde caché local (datos corruptos).'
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
 * Objeto fachada inmutable del servicio de compresión para inyección en Repositorios,
 * Web Workers y Stores de estado.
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

