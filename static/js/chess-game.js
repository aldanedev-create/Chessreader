// @ts-check

/**
 * @typedef {Object} ChessLike
 * @property {() => any[][]} board
 * @property {(moves: any) => any} move
 * @property {(moves: any) => any[]} moves
 * @property {(square: string) => ({type: string, color: string}|null)} get
 * @property {() => "w"|"b"} turn
 * @property {() => boolean} isCheckmate
 * @property {() => boolean} isStalemate
 * @property {() => boolean} isDraw
 * @property {() => boolean} isGameOver
 * @property {() => boolean} inCheck
 * @property {() => void} undo
 * @property {() => string} fen
 * @property {(opts?: any) => any[]} history
 */

/** @typedef {new () => ChessLike} ChessCtor */
/** @typedef {new (config?: string) => any} EngineCtor */

const statusEl = /** @type {HTMLElement} */ (document.getElementById("chess-status"));
const movesEl = /** @type {HTMLElement} */ (document.getElementById("chess-moves"));
const hudEl = /** @type {HTMLElement} */ (document.getElementById("chess-hud"));
const undoBtn = /** @type {HTMLButtonElement} */ (document.getElementById("chess-undo"));
const restartBtn = /** @type {HTMLButtonElement} */ (document.getElementById("chess-restart"));
const analyzeBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById("chess-analyze"));
const analysisEl = /** @type {HTMLElement|null} */ (document.getElementById("chess-analysis"));
const aiLevelSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById("chess-ai-level"));
const container = /** @type {HTMLElement} */ (document.getElementById("chess-3d-container"));

const ChessCtor = /** @type {ChessCtor} */ (/** @type {any} */ (window).Chess);
const EngineCtor = /** @type {EngineCtor} */ (/** @type {any} */ (window).JsChessEngine);
const THREE = /** @type {any} */ (window).THREE;
const OrbitControls = /** @type {any} */ (window).OrbitControls;

/** @type {ChessLike} */ let chess = new ChessCtor();
/** @type {any} */ let engineGame = null;
/** @type {string|null} */ let selectedSquare = null;
/** @type {string[]} */ let legalTargets = [];
/** @type {number} */ let aiLevel = 3;
let computerThinking = false;

// ===== Three.js scene =====
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1a2e);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 9, 9);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(640, 640);
renderer.setPixelRatio(window.devicePixelRatio);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI / 2.2;

// Lighting
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
keyLight.position.set(5, 12, 8);
keyLight.castShadow = true;
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x8899ff, 0.4);
fillLight.position.set(-6, 4, -6);
scene.add(fillLight);

// Board group
const boardGroup = new THREE.Group();
scene.add(boardGroup);
const piecesGroup = new THREE.Group();
scene.add(piecesGroup);
const highlightGroup = new THREE.Group();
scene.add(highlightGroup);

// Square name -> 3D position
const FILES = "abcdefgh";
/** @param {string} sq */
function at(sq) {
  return new THREE.Vector3(
    FILES.indexOf(sq[0]) - 3.5,
    0,
    4.5 - Number(sq[1])
  );
}

// Build board tiles once
function buildBoard() {
  for (let f = 0; f < 8; f++) {
    for (let r = 1; r <= 8; r++) {
      const sq = FILES[f] + r;
      const tile = new THREE.Mesh(
        new THREE.BoxGeometry(1, 0.2, 1),
        new THREE.MeshStandardMaterial({
          color: (f + r) % 2 ? 0x8a5a3c : 0xe8d7b0,
          roughness: 0.8,
        })
      );
      tile.name = sq + " square";
      tile.position.copy(at(sq)).setY(-0.1);
      tile.receiveShadow = true;
      boardGroup.add(tile);
    }
  }
}

// Piece materials
const MAT = {
  w: new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.4, metalness: 0.1 }),
  b: new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.4, metalness: 0.2 }),
};

/** @param {any} p */
function makePiece(p) {
  const group = new THREE.Group();
  const mat = MAT[p.color];
  const h = p.type === "k" ? 0.9 : p.type === "q" ? 0.8 : p.type === "r" ? 0.65 : 0.6;

  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.32, h, 20),
    mat
  );
  body.castShadow = true;
  group.add(body);

  let top;
  if (p.type === "p") top = new THREE.SphereGeometry(0.17, 16, 12);
  else if (p.type === "r") top = new THREE.BoxGeometry(0.44, 0.2, 0.44);
  else if (p.type === "n") top = new THREE.BoxGeometry(0.2, 0.34, 0.46);
  else if (p.type === "b") top = new THREE.ConeGeometry(0.2, 0.35, 16);
  else if (p.type === "q") top = new THREE.SphereGeometry(0.22, 16, 12);
  else top = new THREE.SphereGeometry(0.25, 16, 12);

  const head = new THREE.Mesh(top, mat);
  head.position.y = h + 0.12;
  head.castShadow = true;
  group.add(head);

  return group;
}

function renderBoard3D() {
  while (piecesGroup.children.length) piecesGroup.remove(piecesGroup.children[0]);
  while (highlightGroup.children.length) highlightGroup.remove(highlightGroup.children[0]);

  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const sq = FILES[c] + (8 - r);
      const piece = makePiece(p);
      piece.position.copy(at(sq));
      piece.name = `${p.color === "w" ? "white" : "black"} ${p.type}`;
      piece.userData.square = sq;
      piecesGroup.add(piece);
    }
  }

  for (const sq of legalTargets) {
    const dot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 0.05, 16),
      new THREE.MeshStandardMaterial({ color: 0x4a90d9, emissive: 0x4a90d9, emissiveIntensity: 0.6 })
    );
    dot.position.copy(at(sq)).setY(0.05);
    highlightGroup.add(dot);
  }

  if (selectedSquare) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.42, 32),
      new THREE.MeshBasicMaterial({ color: 0x4a90d9, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(at(selectedSquare)).setY(0.12);
    highlightGroup.add(ring);
  }

  updateStatus();
  renderMoves();
}

// ===== Raycasting =====
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

renderer.domElement.addEventListener("pointerdown", (e) => {
  if (chess.isGameOver()) return;
  if (chess.turn() === "b") return;
  if (computerThinking) return;

  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects([...piecesGroup.children, ...boardGroup.children], true);
  if (hits.length === 0) return;

  let sq = null;
  for (const hit of hits) {
    let obj = hit.object;
    while (obj) {
      if (obj.userData && obj.userData.square) { sq = obj.userData.square; break; }
      if (obj.name && obj.name.endsWith(" square")) { sq = obj.name.split(" ")[0]; break; }
      obj = obj.parent;
    }
    if (sq) break;
  }
  if (sq) onSquareClick(sq);
});

function updateStatus() {
  if (chess.isCheckmate()) statusEl.textContent = `Checkmate — ${chess.turn() === "w" ? "Black" : "White"} wins`;
  else if (chess.isStalemate()) statusEl.textContent = "Stalemate — draw";
  else if (chess.isDraw()) statusEl.textContent = "Draw";
  else if (chess.inCheck()) statusEl.textContent = `${chess.turn() === "w" ? "White" : "Black"} in check`;
  else statusEl.textContent = `${chess.turn() === "w" ? "White" : "Black"} to move`;
  hudEl.textContent = statusEl.textContent;
}

function renderMoves() {
  const history = chess.history({ verbose: true });
  movesEl.innerHTML = history
    .map((/** @type {any} */ m, /** @type {number} */ i) => `<div>${i + 1}. ${m.san}</div>`)
    .join("");
  movesEl.scrollTop = movesEl.scrollHeight;
}

function initEngine() {
  engineGame = new EngineCtor(chess.fen());
}

function computerMove() {
  if (!engineGame || computerThinking) return;
  if (chess.isGameOver()) return;
  computerThinking = true;
  setTimeout(() => {
    try {
      const result = engineGame.ai({ level: aiLevel });
      const move = result.move;
      const keys = Object.keys(move);
      if (keys.length === 0) return;
      const from = keys[0].toLowerCase();
      const to = move[keys[0]].toLowerCase();
      try { chess.move({ from, to, promotion: "q" }); } catch { return; }
      selectedSquare = null;
      legalTargets = [];
      renderBoard3D();
      initEngine();
    } finally {
      computerThinking = false;
    }
  }, 300);
}

/** @param {string} name */
function onSquareClick(name) {
  if (chess.isGameOver() || chess.turn() === "b" || computerThinking) return;
  const piece = chess.get(name);
  if (selectedSquare && legalTargets.includes(name)) {
    const from = selectedSquare;
    try {
      chess.move({ from, to: name, promotion: "q" });
      initEngine();
      computerMove();
    } catch {}
    selectedSquare = null;
    legalTargets = [];
    renderBoard3D();
    return;
  }
  if (piece && piece.color === chess.turn()) {
    selectedSquare = name;
    legalTargets = chess.moves({ square: name, verbose: true })
      .map((/** @type {any} */ m) => /** @type {string} */ (m.to));
  } else {
    selectedSquare = null;
    legalTargets = [];
  }
  renderBoard3D();
}

undoBtn.addEventListener("click", () => {
  chess.undo();
  if (chess.history().length > 0) chess.undo();
  selectedSquare = null;
  legalTargets = [];
  initEngine();
  renderBoard3D();
});

restartBtn.addEventListener("click", () => {
  chess = new ChessCtor();
  selectedSquare = null;
  legalTargets = [];
  computerThinking = false;
  if (analysisEl) analysisEl.textContent = "";
  initEngine();
  renderBoard3D();
});

if (analyzeBtn) {
  analyzeBtn.addEventListener("click", async () => {
    if (!analysisEl) return;
    analysisEl.textContent = "Analyzing…";
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fen: chess.fen() }),
      });
      if (!res.ok) { analysisEl.textContent = "Service unavailable."; return; }
      const r = await res.json();
      analysisEl.textContent =
        `Turn: ${r.turn} · legal: ${r.legal_moves} · check: ${r.is_check} · ` +
        `mate: ${r.is_checkmate} · material: W ${r.material.white} / B ${r.material.black}`;
    } catch { analysisEl.textContent = "Service unavailable."; }
  });
}

if (aiLevelSelect) {
  aiLevelSelect.addEventListener("change", () => {
    aiLevel = parseInt(aiLevelSelect.value, 10);
  });
}

// Animation loop
function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

buildBoard();
initEngine();
renderBoard3D();
animate();

export {};