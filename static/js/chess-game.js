// @ts-check

/**
 * @typedef {Object} ChessLike
 * @property {() => any[][]} board
 * @property {(move: any) => any} move
 * @property {(opts?: any) => any[]} moves
 * @property {(square: string) => ({type: string, color: string}|undefined|null)} get
 * @property {() => "w"|"b"} turn
 * @property {() => boolean} isCheckmate
 * @property {() => boolean} isStalemate
 * @property {() => boolean} isDraw
 * @property {() => boolean} isGameOver
 * @property {() => boolean} isCheck
 * @property {() => any} undo
 * @property {() => string} fen
 * @property {(opts?: any) => any[]} history
 */

/** @typedef {new (fen?: string) => ChessLike} ChessCtor */
/** @typedef {new (config?: string) => any} EngineCtor */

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

const statusEl = el("chess-status");
const movesEl = el("chess-moves");
const hudEl = el("chess-hud");
const undoBtn = /** @type {HTMLButtonElement} */ (el("chess-undo"));
const restartBtn = /** @type {HTMLButtonElement} */ (el("chess-restart"));
const analyzeBtn = /** @type {HTMLButtonElement} */ (el("chess-analyze"));
const analysisEl = el("chess-analysis");
const aiLevelSelect = /** @type {HTMLSelectElement} */ (el("chess-ai-level"));
const labelsBox = /** @type {HTMLInputElement} */ (el("chess-labels"));
const vsComputerBox = /** @type {HTMLInputElement} */ (el("chess-vs-computer"));
const container = el("chess-3d-container");

const w = /** @type {any} */ (window);
const ChessCtor = /** @type {ChessCtor} */ (w.Chess);
const EngineCtor = /** @type {EngineCtor} */ (w.JsChessEngine);
const THREE = w.THREE;
const OrbitControls = w.OrbitControls;

/** @type {ChessLike} */ let chess = new ChessCtor();
/** @type {string|null} */ let selectedSquare = null;
/** @type {string[]} */ let legalTargets = [];
let aiLevel = parseInt(aiLevelSelect.value, 10) || 3;
let computerThinking = false;
/** Bumped whenever pending computer work must be discarded (undo / restart / toggle). */
let aiToken = 0;

const SIZE = 640;

// ===== Three.js scene =====
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1a2e);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 9, 9);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(SIZE, SIZE);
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

const boardGroup = new THREE.Group();
scene.add(boardGroup);
const piecesGroup = new THREE.Group();
scene.add(piecesGroup);
const highlightGroup = new THREE.Group();
scene.add(highlightGroup);

const FILES = "abcdefgh";

/** Square name -> 3D position (white at +z, i.e. near the camera). @param {string} sq */
function at(sq) {
  return new THREE.Vector3(FILES.indexOf(sq[0]) - 3.5, 0, 4.5 - Number(sq[1]));
}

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

/** @type {Record<string, any>} */
const MAT = {
  w: new THREE.MeshStandardMaterial({ color: 0xf3ecd9, roughness: 0.35, metalness: 0.05 }),
  b: new THREE.MeshStandardMaterial({ color: 0x2b2b31, roughness: 0.35, metalness: 0.25 }),
};
/** Contrasting accent for small details (knight's eye, bishop's slit). */
/** @type {Record<string, any>} */
const DETAIL = {
  w: new THREE.MeshStandardMaterial({ color: 0x555560, roughness: 0.5 }),
  b: new THREE.MeshStandardMaterial({ color: 0xd8d0bc, roughness: 0.5 }),
};
const SHARED_MATERIALS = new Set([MAT.w, MAT.b, DETAIL.w, DETAIL.b]);

/** Height of each piece type, used to float its label above it. */
/** @type {Record<string, number>} */
const PIECE_HEIGHT = { p: 0.85, r: 0.92, n: 1.05, b: 1.12, q: 1.25, k: 1.45 };

/** Shared pedestal that every piece stands on: [radius, y] points. */
const BASE = [[0, 0], [0.32, 0], [0.33, 0.04], [0.33, 0.08], [0.27, 0.14], [0.27, 0.18]];

/**
 * Solid of revolution from a [radius, y] profile (bottom to top).
 * @param {number[][]} profile
 * @param {any} mat
 */
function lathe(profile, mat) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), mat);
  mesh.castShadow = true;
  return mesh;
}

/**
 * @param {any} geometry
 * @param {any} mat
 * @param {number} x @param {number} y @param {number} z
 */
function part(geometry, mat, x, y, z) {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

/** Side-view silhouette of a horse head, facing +x. */
function horseHeadGeometry() {
  const pts = [
    [-0.22, 0.22], [-0.22, 0.5], [-0.16, 0.78], [-0.08, 0.98], [0.0, 1.04], [0.04, 0.94],
    [0.1, 0.92], [0.32, 0.74], [0.42, 0.62], [0.4, 0.52], [0.3, 0.52], [0.18, 0.58],
    [0.14, 0.46], [0.26, 0.34], [0.26, 0.22],
  ];
  const shape = new THREE.Shape();
  pts.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.22, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 2,
  });
  geo.translate(-0.1, 0, -0.11); // centre over the pedestal
  return geo;
}

/**
 * Build a recognisable piece: each type has its own silhouette.
 * @param {{type: string, color: string}} p
 */
function makePiece(p) {
  const group = new THREE.Group();
  const mat = MAT[p.color];
  const accent = DETAIL[p.color];

  switch (p.type) {
    case "p": // small round head on a short stem
      group.add(lathe([...BASE, [0.17, 0.3], [0.12, 0.42], [0.2, 0.46], [0.2, 0.5], [0.11, 0.53], [0, 0.53]], mat));
      group.add(part(new THREE.SphereGeometry(0.17, 20, 16), mat, 0, 0.66, 0));
      break;

    case "r": { // tower with battlements
      group.add(lathe([...BASE, [0.22, 0.3], [0.2, 0.62], [0.3, 0.68], [0.3, 0.78], [0.24, 0.78], [0, 0.78]], mat));
      const merlon = new THREE.BoxGeometry(0.13, 0.15, 0.09);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const m = part(merlon, mat, Math.cos(a) * 0.23, 0.85, Math.sin(a) * 0.23);
        m.rotation.y = -a;
        group.add(m);
      }
      break;
    }

    case "n": { // horse head
      group.add(lathe([...BASE, [0.24, 0.22], [0.2, 0.26], [0, 0.26]], mat));
      const head = new THREE.Group();
      head.add(part(horseHeadGeometry(), mat, 0, 0, 0));
      const eye = new THREE.SphereGeometry(0.028, 8, 8);
      head.add(part(eye, accent, 0.07, 0.78, 0.13));
      head.add(part(eye, accent, 0.07, 0.78, -0.13));
      // Face the opponent (White -> -z, Black -> +z), turned ~50 degrees so the
      // horse's profile is visible from the usual camera angle.
      head.rotation.y = (p.color === "w" ? Math.PI / 2 : -Math.PI / 2) - 0.85;
      group.add(head);
      break;
    }

    case "b": { // pointed mitre with a diagonal slit and a small ball
      group.add(lathe([...BASE, [0.22, 0.3], [0.13, 0.52], [0.19, 0.58], [0.19, 0.63], [0.1, 0.67], [0, 0.67]], mat));
      const mitre = part(new THREE.SphereGeometry(0.17, 20, 16), mat, 0, 0.87, 0);
      mitre.scale.y = 1.55;
      group.add(mitre);
      const slit = part(new THREE.BoxGeometry(0.2, 0.035, 0.42), accent, 0.02, 0.92, 0);
      slit.rotation.z = 0.7;
      group.add(slit);
      group.add(part(new THREE.SphereGeometry(0.06, 12, 10), mat, 0, 1.08, 0));
      break;
    }

    case "q": { // tall body with a crown of points
      group.add(lathe([...BASE, [0.24, 0.3], [0.14, 0.6], [0.17, 0.68], [0.15, 0.74], [0.26, 0.86], [0.3, 1.0], [0.2, 1.02], [0, 1.02]], mat));
      const bead = new THREE.SphereGeometry(0.05, 10, 8);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        group.add(part(bead, mat, Math.cos(a) * 0.27, 1.04, Math.sin(a) * 0.27));
      }
      group.add(part(new THREE.SphereGeometry(0.09, 14, 12), mat, 0, 1.13, 0));
      break;
    }

    default: // king: broad crown topped with a cross
      group.add(lathe([...BASE, [0.24, 0.3], [0.15, 0.62], [0.2, 0.7], [0.24, 0.8], [0.25, 0.95], [0.19, 1.05], [0.1, 1.07], [0, 1.07]], mat));
      group.add(part(new THREE.BoxGeometry(0.08, 0.34, 0.08), mat, 0, 1.24, 0));
      group.add(part(new THREE.BoxGeometry(0.26, 0.08, 0.08), mat, 0, 1.3, 0));
  }
  return group;
}

/** @type {Map<string, any>} */
const labelTextures = new Map();

/**
 * Floating letter badge (K, Q, R, B, N, P) shown above a piece when labels are on.
 * @param {string} letter
 */
function makeLabel(letter) {
  let tex = labelTextures.get(letter);
  if (!tex) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
    g.fillStyle = "#4f46e5";
    g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
    g.lineWidth = 6; g.strokeStyle = "#ffffff"; g.stroke();
    g.fillStyle = "#ffffff";
    g.font = "bold 74px system-ui, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(letter, 64, 70);
    tex = new THREE.CanvasTexture(c);
    labelTextures.set(letter, tex);
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sprite.scale.set(0.42, 0.42, 1);
  sprite.renderOrder = 10;
  sprite.raycast = () => {}; // labels must never swallow clicks meant for squares
  return sprite;
}

/** Remove and dispose everything in a group (shared materials and label textures are kept). @param {any} group */
function clearGroup(group) {
  while (group.children.length) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((/** @type {any} */ obj) => {
      if (obj.geometry && !obj.isSprite) obj.geometry.dispose();
      if (obj.material && !SHARED_MATERIALS.has(obj.material)) obj.material.dispose();
    });
  }
}

function renderBoard3D() {
  clearGroup(piecesGroup);
  clearGroup(highlightGroup);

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
      if (labelsBox.checked) {
        const label = makeLabel(p.type.toUpperCase());
        label.position.set(0, PIECE_HEIGHT[p.type] + 0.3, 0);
        piece.add(label);
      }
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

// ===== Input: click on a square, but not when the user is orbiting the camera =====
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
/** @type {{x: number, y: number}|null} */
let pointerDownAt = null;

renderer.domElement.addEventListener("pointerdown", (/** @type {PointerEvent} */ e) => {
  pointerDownAt = { x: e.clientX, y: e.clientY };
});

renderer.domElement.addEventListener("pointerup", (/** @type {PointerEvent} */ e) => {
  const start = pointerDownAt;
  pointerDownAt = null;
  if (!start) return;
  if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return; // it was a drag
  if (!canHumanMove()) return;

  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects([...piecesGroup.children, ...boardGroup.children], true);

  /** @type {string|null} */
  let sq = null;
  for (const hit of hits) {
    /** @type {any} */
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

function vsComputer() {
  return vsComputerBox.checked;
}

/** Against the computer the human plays White; otherwise both sides are human. */
function canHumanMove() {
  if (chess.isGameOver() || computerThinking) return false;
  if (vsComputer() && chess.turn() === "b") return false;
  return true;
}

function updateStatus() {
  const side = chess.turn() === "w" ? "White" : "Black";
  const other = chess.turn() === "w" ? "Black" : "White";
  if (chess.isCheckmate()) statusEl.textContent = `Checkmate — ${other} wins`;
  else if (chess.isStalemate()) statusEl.textContent = "Stalemate — draw";
  else if (chess.isDraw()) statusEl.textContent = "Draw";
  else if (computerThinking) statusEl.textContent = "Computer is thinking…";
  else if (chess.isCheck()) statusEl.textContent = `${side} in check`;
  else statusEl.textContent = `${side} to move`;
  hudEl.textContent = statusEl.textContent;
}

function renderMoves() {
  /** @type {{san: string}[]} */
  const history = chess.history({ verbose: true });
  const rows = [];
  for (let i = 0; i < history.length; i += 2) {
    const white = history[i].san;
    const black = history[i + 1] ? history[i + 1].san : "";
    rows.push(`<div>${i / 2 + 1}. ${white} ${black}</div>`);
  }
  movesEl.innerHTML = rows.join("");
  movesEl.scrollTop = movesEl.scrollHeight;
}

function clearSelection() {
  selectedSquare = null;
  legalTargets = [];
}

/** Ask the engine for Black's reply (only when playing vs the computer). */
function computerMove() {
  if (!vsComputer() || computerThinking) return;
  if (chess.isGameOver() || chess.turn() !== "b") return;

  computerThinking = true;
  const token = ++aiToken;
  updateStatus();

  setTimeout(() => {
    // Undo / restart / toggling the checkbox invalidates this request.
    if (token !== aiToken) return;
    try {
      const engine = new EngineCtor(chess.fen());
      const { move } = engine.ai({ level: aiLevel });
      const from = Object.keys(move)[0];
      if (!from) return;
      chess.move({ from: from.toLowerCase(), to: String(move[from]).toLowerCase(), promotion: "q" });
    } catch (err) {
      console.error("Computer move failed:", err);
    } finally {
      if (token === aiToken) {
        computerThinking = false;
        clearSelection();
        renderBoard3D();
      }
    }
  }, 250);
}

/** @param {string} name */
function onSquareClick(name) {
  if (!canHumanMove()) return;
  const piece = chess.get(name);

  if (selectedSquare && legalTargets.includes(name)) {
    try {
      chess.move({ from: selectedSquare, to: name, promotion: "q" });
    } catch (err) {
      console.error("Illegal move:", err);
    }
    clearSelection();
    renderBoard3D();
    computerMove();
    return;
  }

  if (piece && piece.color === chess.turn()) {
    selectedSquare = name;
    legalTargets = chess
      .moves({ square: name, verbose: true })
      .map((/** @type {{to: string}} */ m) => m.to);
  } else {
    clearSelection();
  }
  renderBoard3D();
}

/** Cancel any in-flight computer move. */
function cancelComputer() {
  aiToken++;
  computerThinking = false;
}

undoBtn.addEventListener("click", () => {
  cancelComputer();
  chess.undo();
  // Against the computer, step back to the human's (White's) turn.
  if (vsComputer() && chess.turn() === "b") chess.undo();
  clearSelection();
  renderBoard3D();
});

restartBtn.addEventListener("click", () => {
  cancelComputer();
  chess = new ChessCtor();
  clearSelection();
  analysisEl.textContent = "";
  renderBoard3D();
});

vsComputerBox.addEventListener("change", () => {
  cancelComputer();
  clearSelection();
  renderBoard3D();
  computerMove(); // if it is Black's turn, the computer takes over immediately
});

labelsBox.addEventListener("change", renderBoard3D);

analyzeBtn.addEventListener("click", async () => {
  analysisEl.textContent = "Analyzing…";
  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fen: chess.fen() }),
    });
    const r = await res.json();
    if (!res.ok) {
      const msg = typeof r.error === "string" ? r.error : (r.error && r.error.message) || "Request failed";
      analysisEl.textContent = `Analysis failed: ${msg}`;
      return;
    }
    const flags = [r.is_checkmate && "checkmate", r.is_stalemate && "stalemate", r.is_draw && "draw", r.is_check && "check"]
      .filter(Boolean)
      .join(", ");
    analysisEl.textContent =
      `Turn: ${r.turn} · legal moves: ${r.legal_moves} · ` +
      `material: White ${r.material.white} / Black ${r.material.black}` +
      (flags ? ` · ${flags}` : "");
  } catch {
    analysisEl.textContent = "Service unavailable.";
  }
});

aiLevelSelect.addEventListener("change", () => {
  aiLevel = parseInt(aiLevelSelect.value, 10) || 3;
});

// Test/debug hook: screen position (client coords) of a square's centre.
w.__chessReader = {
  /** @param {string} sq */
  squareToClient(sq) {
    const v = at(sq).setY(0.3).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
    };
  },
  fen: () => chess.fen(),
  isThinking: () => computerThinking,
};

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

buildBoard();
renderBoard3D();
animate();

export {};
