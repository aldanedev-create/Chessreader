from flaxon import Router
from flaxon.validation import Schema, StrField

router = Router(prefix="/api")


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
        return {"error": "python-chess not installed"}, 503

    try:
        board = chess.Board(data.fen)
    except ValueError as e:
        return {"error": f"Invalid FEN: {e}"}, 400

    return {
        "fen": data.fen,
        "turn": "white" if board.turn == chess.WHITE else "black",
        "is_check": board.is_check(),
        "is_checkmate": board.is_checkmate(),
        "is_stalemate": board.is_stalemate(),
        "is_draw": board.is_draw(),
        "legal_moves": board.legal_moves.count(),
        "material": {
            "white": sum(
                len(board.pieces(pt, chess.WHITE)) for pt in chess.PIECE_TYPES
            ),
            "black": sum(
                len(board.pieces(pt, chess.BLACK)) for pt in chess.PIECE_TYPES
            ),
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
        return {"error": "python-chess not installed"}, 503

    import io
    import chess.pgn as pgn_mod

    game = pgn_mod.read_game(io.StringIO(data.pgn))
    if game is None:
        return {"valid": False, "error": "Could not parse PGN"}

    board = game.board()
    move_count = 0
    for move in game.mainline_moves():
        if move not in board.legal_moves:
            return {
                "valid": False,
                "error": f"Illegal move at ply {move_count + 1}",
                "move": str(move),
            }
        board.push(move)
        move_count += 1

    return {
        "valid": True,
        "moves": move_count,
        "final_fen": board.fen(),
    }