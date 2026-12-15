import io

from flaxon import JSONResponse, Router
from flaxon.validation import Schema, StrField

router = Router(prefix="/api")

PIECE_VALUES = {"p": 1, "n": 3, "b": 3, "r": 5, "q": 9}


class AnalyzeRequest(Schema):
    fen = StrField(required=True, min_length=10, max_length=200)


class PgnRequest(Schema):
    pgn = StrField(required=True, min_length=1, max_length=50000)


def _get_chess():
    """Lazy import so the app still boots without python-chess installed."""
    try:
        import chess

        return chess
    except ImportError:
        return None


def _error(message: str, status: int) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


@router.get("/health")
async def health():
    return {"status": "ok", "service": "chess-analyzer"}


@router.post(
    "/analyze",
    tags=["chess"],
    summary="Analyze a FEN position",
    description="Return material count, legal move count, and check/checkmate status.",
    responses={200: (dict, "Analysis result"), 400: (dict, "Invalid FEN")},
)
async def analyze(data: AnalyzeRequest):
    chess = _get_chess()
    if chess is None:
        return _error("python-chess not installed", 503)

    try:
        board = chess.Board(data.fen)
    except ValueError as e:
        return _error(f"Invalid FEN: {e}", 400)

    # python-chess has no Board.is_draw(); build it the way chess.js does:
    # stalemate, insufficient material, 50-move rule or threefold repetition.
    is_draw = (
        board.is_stalemate()
        or board.is_insufficient_material()
        or board.halfmove_clock >= 100
        or board.is_repetition(3)
    )

    def material(color) -> int:
        return sum(
            len(board.pieces(chess.PIECE_SYMBOLS.index(sym), color)) * value
            for sym, value in PIECE_VALUES.items()
        )

    def piece_count(color) -> int:
        return sum(len(board.pieces(pt, color)) for pt in chess.PIECE_TYPES)

    return {
        "fen": board.fen(),
        "turn": "white" if board.turn == chess.WHITE else "black",
        "is_check": board.is_check(),
        "is_checkmate": board.is_checkmate(),
        "is_stalemate": board.is_stalemate(),
        "is_draw": is_draw,
        "legal_moves": board.legal_moves.count(),
        # Point value (P=1, N/B=3, R=5, Q=9), kings excluded.
        "material": {"white": material(chess.WHITE), "black": material(chess.BLACK)},
        "piece_count": {
            "white": piece_count(chess.WHITE),
            "black": piece_count(chess.BLACK),
        },
    }


@router.post(
    "/pgn/validate",
    tags=["chess"],
    summary="Validate a PGN string",
    description="Parse a PGN and verify every move is legal.",
    responses={200: (dict, "Validation result")},
)
async def validate_pgn(data: PgnRequest):
    chess = _get_chess()
    if chess is None:
        return _error("python-chess not installed", 503)

    import chess.pgn as pgn_mod

    game = pgn_mod.read_game(io.StringIO(data.pgn))
    if game is None:
        return {"valid": False, "error": "Could not parse PGN"}

    # read_game() is lenient: illegal/unparseable moves do not raise, they are
    # collected in game.errors and the movetext is truncated at that point.
    board = game.board()
    moves = 0
    for move in game.mainline_moves():
        board.push(move)
        moves += 1

    if game.errors:
        return {
            "valid": False,
            "error": f"Illegal or unparseable move after ply {moves}: {game.errors[0]}",
            "moves": moves,
        }

    return {"valid": True, "moves": moves, "final_fen": board.fen()}
