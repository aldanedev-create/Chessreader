// @ts-check

/** @typedef {import("./types.js").PdfRecord} PdfRecordType */

const DB_NAME = "chessreader-pdf";
const STORE = "documents";

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @returns {T}
 */
function el(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return /** @type {T} */ (node);
}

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

/** @type {Promise<IDBDatabase>} */
const dbPromise = openDb();

/** @param {PdfRecordType} record */
async function putRecord(record) {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve(undefined);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * @param {string} id
 * @returns {Promise<PdfRecordType|undefined>}
 */
async function getRecord(id) {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
    req.onsuccess = () => resolve(/** @type {PdfRecordType|undefined} */ (req.result));
    req.onerror = () => reject(req.error);
  });
}

/** @returns {Promise<PdfRecordType[]>} */
async function listRecords() {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
    req.onsuccess = () =>
      resolve(/** @type {PdfRecordType[]} */ (req.result).sort((a, b) => a.addedAt - b.addedAt));
    req.onerror = () => reject(req.error);
  });
}

/** @type {any} */ let pdfDoc = null;
/** @type {string|null} */ let currentId = null;
let currentPage = 1;
let currentZoom = 1;
/** @type {any} */ let renderTask = null;
let renderSeq = 0;

const canvas = /** @type {HTMLCanvasElement} */ (el("pdf-canvas"));
const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
const pageInfo = el("pdf-page-info");
const zoomInfo = el("pdf-zoom-info");
const statusEl = el("pdf-status");
const listEl = el("pdf-list");
const uploadInput = /** @type {HTMLInputElement} */ (el("pdf-upload"));
const prevBtn = /** @type {HTMLButtonElement} */ (el("pdf-prev"));
const nextBtn = /** @type {HTMLButtonElement} */ (el("pdf-next"));
const zoomInBtn = /** @type {HTMLButtonElement} */ (el("pdf-zoom-in"));
const zoomOutBtn = /** @type {HTMLButtonElement} */ (el("pdf-zoom-out"));

/** @param {string} msg */
function setStatus(msg) {
  statusEl.textContent = msg;
}

function updateControls() {
  const pages = pdfDoc ? pdfDoc.numPages : 0;
  pageInfo.textContent = pdfDoc ? `${currentPage} / ${pages}` : "— / —";
  zoomInfo.textContent = `${Math.round(currentZoom * 100)}%`;
  prevBtn.disabled = !pdfDoc || currentPage <= 1;
  nextBtn.disabled = !pdfDoc || currentPage >= pages;
}

async function renderPage() {
  if (!pdfDoc) return;
  const seq = ++renderSeq;

  // pdf.js refuses to draw twice on one canvas at once: cancel the previous render first.
  if (renderTask) {
    renderTask.cancel();
    try { await renderTask.promise; } catch { /* RenderingCancelledException */ }
    renderTask = null;
  }
  if (seq !== renderSeq) return; // a newer render superseded this one

  const page = await pdfDoc.getPage(currentPage);
  if (seq !== renderSeq) return;
  const viewport = page.getViewport({ scale: currentZoom * 1.5 });
  canvas.width = viewport.width;
  canvas.height = viewport.height;

  renderTask = page.render({ canvasContext: ctx, viewport });
  try {
    await renderTask.promise;
  } catch (err) {
    if (/** @type {any} */ (err)?.name !== "RenderingCancelledException") throw err;
    return;
  }
  updateControls();
}

/** @param {PdfRecordType} record */
async function loadDocument(record) {
  try {
    setStatus(`Loading ${record.name}…`);
    const pdfjsLib = /** @type {any} */ (window).pdfjsLib;
    const data = await record.blob.arrayBuffer();
    const doc = await pdfjsLib.getDocument({ data }).promise;
    pdfDoc = doc;
    currentId = record.id;
    currentPage = Math.min(Math.max(record.page || 1, 1), doc.numPages);
    currentZoom = record.zoom || 1;
    setStatus(record.name);
    highlightActive();
    updateControls();
    await renderPage();
  } catch (err) {
    console.error(err);
    setStatus(`Could not open ${record.name}: ${/** @type {any} */ (err)?.message ?? err}`);
  }
}

async function saveProgress() {
  if (!currentId) return;
  const rec = await getRecord(currentId);
  if (!rec) return;
  rec.page = currentPage;
  rec.zoom = currentZoom;
  await putRecord(rec);
}

function highlightActive() {
  listEl.querySelectorAll("button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.id === currentId);
  });
}

async function renderList() {
  const records = await listRecords();
  listEl.innerHTML = "";
  for (const rec of records) {
    const btn = document.createElement("button");
    btn.textContent = rec.name;
    btn.title = rec.name;
    btn.dataset.id = rec.id;
    btn.addEventListener("click", () => loadDocument(rec));
    listEl.appendChild(btn);
  }
  highlightActive();
}

uploadInput.addEventListener("change", async () => {
  const files = uploadInput.files;
  if (!files || files.length === 0) return;
  /** @type {PdfRecordType|null} */
  let first = null;
  for (const file of Array.from(files)) {
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) continue;
    const record = /** @type {PdfRecordType} */ ({
      id: crypto.randomUUID(),
      name: file.name,
      blob: file,
      page: 1,
      zoom: 1,
      addedAt: Date.now(),
    });
    await putRecord(record);
    first = first ?? record;
  }
  uploadInput.value = "";
  await renderList();
  if (first) await loadDocument(first); // open what was just uploaded
});

prevBtn.addEventListener("click", async () => {
  if (currentPage > 1) { currentPage--; updateControls(); await renderPage(); await saveProgress(); }
});
nextBtn.addEventListener("click", async () => {
  if (pdfDoc && currentPage < pdfDoc.numPages) { currentPage++; updateControls(); await renderPage(); await saveProgress(); }
});
zoomInBtn.addEventListener("click", async () => {
  currentZoom = Math.min(currentZoom + 0.25, 4); updateControls(); await renderPage(); await saveProgress();
});
zoomOutBtn.addEventListener("click", async () => {
  currentZoom = Math.max(currentZoom - 0.25, 0.5); updateControls(); await renderPage(); await saveProgress();
});

renderList().catch((err) => {
  console.error(err);
  setStatus("Could not open local storage (IndexedDB).");
});

export {};
