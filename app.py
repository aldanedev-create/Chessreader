import os
from pathlib import Path

from flaxon import Flaxon, Request
from flaxon.jinax import Jinax

from service import router as api_router

BASE_DIR = Path(__file__).parent

app = Flaxon(
    "ChessReader",
    # Set CHESSREADER_DEBUG=0 in production (debug mode exposes tracebacks).
    debug=os.environ.get("CHESSREADER_DEBUG", "1") != "0",
    openapi={
        "title": "ChessReader API",
        "version": "1.0.0",
        "description": "Chess analysis service.",
    },
)
app.use_templates(Jinax(str(BASE_DIR / "templates"), auto_reload=True))
app.mount_static("/static", str(BASE_DIR / "static"))

app.include_router(api_router)


@app.get("/")
async def home(request: Request):
    return await request.render("home.html", {"title": "ChessReader"})


@app.get("/pdf")
async def pdf_reader(request: Request):
    return await request.render("pdf_reader.html", {"title": "PDF Reader"})


@app.get("/chess")
async def chess(request: Request):
    return await request.render("chess.html", {"title": "Chess"})
