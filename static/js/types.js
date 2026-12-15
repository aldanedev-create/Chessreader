// @ts-check

/**
 * @typedef {Object} PdfRecord
 * @property {string} id
 * @property {string} name
 * @property {Blob} blob
 * @property {number} page
 * @property {number} zoom
 * @property {number} addedAt
 */

/**
 * @typedef {Object} MoveRecord
 * @property {string} san
 * @property {string} from
 * @property {string} to
 * @property {string} color
 */

/**
 * @typedef {Object} GameSnapshot
 * @property {string} fen
 * @property {MoveRecord[]} moves
 */

export {};