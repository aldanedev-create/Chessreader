// @ts-check

/** @typedef {import("./types.js").PdfRecord} PdfRecordType */

const DB_NAME = "chessreader-pdf";
const STORE = "documents";

/** @returns {Promise<IDBDatabase>} */
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * @param {IDBDatabase} db
 * @param {PdfRecordType} record
 */
function putRecord(db, record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve(undefined);
    tx.onerror = () => reject(tx.error);
  });
}

/** @returns {Promise<PdfRecordType[]>} */
async function listRecords() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve(/** @type {PdfRecordType[]} */ (req.result));
    req.onerror = () => reject(req.error);
  });
}

/** @type {any} */ let pdfDoc = null;
/** @type {string|null} */ let currentId = null;
let currentPage = 1;
let currentZoom = 1;
/** @type {IDBDatabase|null} */ let db = null;

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("pdf-canvas"));
const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
const pageInfo = /** @type {HTMLElement} */ (document.getElementById("pdf-page-info"));
const zoomInfo = /** @type {HTMLElement} */ (document.getElementById("pdf-zoom-info"));
const statusEl = /** @type {HTMLElement} */ (document.getElementById("pdf-status"));
const listEl = /** @type {HTMLElement} */ (document.getElementById("pdf-list"));
const uploadInput = /** @type {HTMLInputElement} */ (document.getElementById("pdf-upload"));
const prevBtn = /** @type {HTMLButtonElement} */ (document.getElementById("pdf-prev"));
const nextBtn = /** @type {HTMLButtonElement} */ (document.getElementById("pdf-next"));
const zoomInBtn = /** @type {HTMLButtonElement} */ (document.getElementById("pdf-zoom-in"));
const zoomOutBtn = /** @type {HTMLButtonElement} */ (document.getElementById("pdf-zoom-out"));

/** @param {string} msg */
function setStatus(msg) {
  statusEl.textContent = msg;
}

async function renderPage() {
  if (!pdfDoc) return;
  const page = await pdfDoc.getPage(currentPage);
  const viewport = page.getViewport({ scale: currentZoom * 1.5 });
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: ctx, viewport }).promise;
  pageInfo.textContent = `${currentPage} / ${pdfDoc.numPages}`;
  zoomInfo.textContent = `${Math.round(currentZoom * 100)}%`;
  prevBtn.disabled = currentPage <= 1;
  nextBtn.disabled = currentPage >= pdfDoc.numPages;
}

/** @param {PdfRecordType} record */
async function loadDocument(record) {
  currentId = record.id;
  currentPage = record.page || 1;
  currentZoom = record.zoom || 1;
  const data = await record.blob.arrayBuffer();
  const pdfjsLib = /** @type {any} */ (window).pdfjsLib;
  pdfDoc = await pdfjsLib.getDocument({ data }).promise;
  setStatus(record.name);
  await renderPage();
  highlightActive();
  renderList();
}

async function saveProgress() {
  if (!currentId || !db) return;
  const records = await listRecords();
  const rec = records.find((/** @type {PdfRecordType} */ r) => r.id === currentId);
  if (!rec) return;
  rec.page = currentPage;
  rec.zoom = currentZoom;
  await putRecord(db, rec);
}

function highlightActive() {
  listEl.querySelectorAll("button").forEach((/** @type {any} */ btn) => {
    btn.classList.toggle("active", btn.dataset.id === currentId);
  });
}

async function renderList() {
  const records = await listRecords();
  listEl.innerHTML = "";
  for (const rec of records) {
    const btn = document.createElement("button");
    btn.textContent = rec.name;
    btn.dataset.id = rec.id;
    btn.addEventListener("click", () => loadDocument(rec));
    listEl.appendChild(btn);
  }
  highlightActive();
}

uploadInput.addEventListener("change", async () => {
  const files = uploadInput.files;
  if (!files) return;
  for (const file of Array.from(files)) {
    const record = /** @type {PdfRecordType} */ ({
      id: crypto.randomUUID(),
      name: file.name,
      blob: file,
      page: 1,
      zoom: 1,
      addedAt: Date.now(),
    });
    if (db) await putRecord(db, record);
  }
  uploadInput.value = "";
  renderList();
});

prevBtn.addEventListener("click", async () => {
  if (currentPage > 1) { currentPage--; await renderPage(); await saveProgress(); }
});
nextBtn.addEventListener("click", async () => {
  if (pdfDoc && currentPage < pdfDoc.numPages) { currentPage++; await renderPage(); await saveProgress(); }
});
zoomInBtn.addEventListener("click", async () => {
  currentZoom = Math.min(currentZoom + 0.25, 4); await renderPage(); await saveProgress();
});
zoomOutBtn.addEventListener("click", async () => {
  currentZoom = Math.max(currentZoom - 0.25, 0.5); await renderPage(); await saveProgress();
});

(async function init() {
  db = await openDb();
  renderList();
})();

export {};