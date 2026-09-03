"""
Legendas para os filmes de torrent.

Duas fontes, nesta ordem:

1. Legendas que vêm dentro do próprio torrent (.srt/.ass/.sub) — funcionam sem
   configuração nenhuma, já que a engine baixa esses arquivos junto com o vídeo.
2. OpenSubtitles, casando pelo IMDb ID que o TMDB fornece. Usa a API v1 quando
   há chave configurada (OPENSUBTITLES_API_KEY) e cai para o endpoint legado
   sem chave quando não há.

Tudo é entregue ao navegador em WebVTT, que é o único formato que a tag
<track> do <video> entende. O MPV recebe a mesma URL e aceita VTT sem problema.
"""

import os
import re
import gzip
import json
import time
import hashlib
import urllib.parse
import urllib.request

from core.config import (
    CACHE_DIR,
    USER_AGENT,
    OPENSUBTITLES_API_KEY,
    SUBTITLE_LANGUAGES
)
from core.torrent import engine

SUBTITLE_CACHE_DIR = os.path.join(CACHE_DIR, "subtitles")
os.makedirs(SUBTITLE_CACHE_DIR, exist_ok=True)

SUBTITLE_EXTS = (".srt", ".vtt", ".ass", ".ssa", ".sub")

# Nomes de idioma para exibição
LANGUAGE_LABELS = {
    "pt-br": "🇧🇷 Português (Brasil)",
    "pob": "🇧🇷 Português (Brasil)",
    "pt": "🇵🇹 Português",
    "por": "🇵🇹 Português",
    "en": "🇺🇸 Inglês",
    "eng": "🇺🇸 Inglês",
    "es": "🇪🇸 Espanhol",
    "spa": "🇪🇸 Espanhol"
}

OS_API = "https://api.opensubtitles.com/api/v1"
OS_LEGACY = "https://rest.opensubtitles.org"


def language_label(code):
    return LANGUAGE_LABELS.get((code or "").lower(), (code or "?").upper())


def preferred_languages():
    return [l.strip() for l in (SUBTITLE_LANGUAGES or "pt-BR,en").split(",") if l.strip()]


# --------------------------------------------------------------- conversão

def _decode(raw):
    """Legenda brasileira vem em UTF-8 ou CP1252 na mesma proporção."""
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except (UnicodeDecodeError, AttributeError):
            continue
    return raw.decode("utf-8", errors="ignore")


TIMESTAMP_RE = re.compile(r"(\d{1,2}:\d{2}:\d{2}),(\d{3})")
INDEX_LINE_RE = re.compile(r"^\d+$")


def srt_to_vtt(text):
    """Converte SRT em WebVTT (vírgula -> ponto nos tempos, cabeçalho WEBVTT)."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("﻿")

    if text.lstrip().upper().startswith("WEBVTT"):
        return text

    linhas = []
    for linha in text.split("\n"):
        stripped = linha.strip()
        # O número sequencial do SRT não é necessário no VTT
        if INDEX_LINE_RE.match(stripped):
            continue
        if "-->" in linha:
            linha = TIMESTAMP_RE.sub(r"\1.\2", linha)
        linhas.append(linha)

    corpo = "\n".join(linhas).strip("\n")
    return "WEBVTT\n\n" + corpo + "\n"


# Propaganda que o OpenSubtitles injeta como primeira legenda do arquivo
AD_PATTERNS = (
    "opensubtitles",
    "osdb.link",
    "anuncie seu produto",
    "watch online movies",
    "legende conosco",
    "api.opensub",
    "sponsored by",
    "advertise your product"
)


def _strip_ads(vtt_text):
    """Remove os blocos de legenda que são só propaganda do site."""
    blocos = vtt_text.split("\n\n")
    limpos = []
    for bloco in blocos:
        conteudo = bloco.lower()
        # Só descarta blocos de fala (com timestamp), nunca o cabeçalho WEBVTT
        if "-->" in bloco and any(p in conteudo for p in AD_PATTERNS):
            continue
        limpos.append(bloco)
    return "\n\n".join(limpos)


def to_vtt_bytes(raw, filename=""):
    """Normaliza qualquer legenda suportada para bytes de WebVTT em UTF-8."""
    text = _decode(raw)
    if filename.lower().endswith((".ass", ".ssa")):
        text = _ass_to_srt(text)
    return _strip_ads(srt_to_vtt(text)).encode("utf-8")


ASS_DIALOGUE_RE = re.compile(r"^Dialogue:\s*[^,]*,([^,]+),([^,]+),(?:[^,]*,){6}(.*)$", re.M)


def _ass_to_srt(text):
    """Conversão simples de ASS/SSA para SRT (descarta estilos e posicionamento)."""
    blocos = []
    for idx, match in enumerate(ASS_DIALOGUE_RE.finditer(text), 1):
        inicio, fim, conteudo = match.group(1).strip(), match.group(2).strip(), match.group(3)
        conteudo = re.sub(r"\{[^}]*\}", "", conteudo).replace("\\N", "\n").replace("\\n", "\n")
        blocos.append(f"{idx}\n{_ass_time(inicio)} --> {_ass_time(fim)}\n{conteudo.strip()}\n")
    return "\n".join(blocos)


def _ass_time(value):
    # ASS usa h:mm:ss.cc (centésimos); SRT usa hh:mm:ss,mmm
    partes = value.split(":")
    if len(partes) != 3:
        return "00:00:00,000"
    h, m, s = partes
    segundos, _, centesimos = s.partition(".")
    return f"{int(h):02d}:{int(m):02d}:{int(segundos):02d},{(centesimos or '0').ljust(3, '0')[:3]}"


# --------------------------------------------- legendas dentro do torrent

def list_torrent_subtitles(tid):
    """Arquivos de legenda que vieram dentro do torrent."""
    try:
        arquivos = engine.list_files(tid)
    except Exception:
        return []

    legendas = []
    for arquivo in arquivos:
        if not arquivo["name"].lower().endswith(SUBTITLE_EXTS):
            continue
        nome = arquivo["name"]
        legendas.append({
            "id": f"torrent:{arquivo['index']}",
            "source": "torrent",
            "file_index": arquivo["index"],
            "name": nome,
            "language": _guess_language(nome),
            "language_label": language_label(_guess_language(nome)),
            "size": arquivo["size"],
            "ready": arquivo["percent"] >= 100
        })
    return legendas


LANG_HINTS = [
    (("pt-br", "ptbr", "pob", "brazil", "brasil", "portugues", "português", "dublado", "legendado"), "pt-BR"),
    (("pt", "por", "portuguese"), "pt"),
    (("en", "eng", "english", "ingles"), "en"),
    (("es", "spa", "spanish", "espanol", "español"), "es")
]


def _guess_language(filename):
    low = filename.lower()
    for hints, code in LANG_HINTS:
        if any(re.search(rf"[\W_]{re.escape(h)}[\W_]|^{re.escape(h)}[\W_]", low) for h in hints):
            return code
    return "?"


def read_torrent_subtitle(tid, file_index, timeout=90.0):
    """Baixa (priorizando) e devolve a legenda do torrent já convertida em VTT."""
    info = engine.get_file_info(tid, file_index)
    if info["size"] > 5 * 1024 * 1024:
        raise ValueError("Arquivo grande demais para ser uma legenda.")

    engine.prioritize_extra_file(tid, file_index)
    partes = list(engine.iter_file_range(tid, file_index, 0, info["size"] - 1,
                                         chunk_size=256 * 1024, piece_timeout=timeout))
    return to_vtt_bytes(b"".join(partes), info["name"])


# ------------------------------------------------------------ OpenSubtitles

def _cache_path(key):
    return os.path.join(SUBTITLE_CACHE_DIR, hashlib.md5(key.encode("utf-8")).hexdigest() + ".vtt")


def _http_json(url, headers=None, data=None, timeout=12):
    req = urllib.request.Request(url, data=data, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def search_online(imdb_id=None, query=None, year=None, languages=None, limit=12):
    """
    Procura legendas no OpenSubtitles. Usa a API v1 quando há chave; senão,
    o endpoint legado, que não exige cadastro.
    """
    languages = languages or preferred_languages()

    if OPENSUBTITLES_API_KEY:
        try:
            return _search_api_v1(imdb_id, query, year, languages, limit)
        except Exception as e:
            print(f"[Legendas] API v1 falhou ({e}); tentando endpoint legado")

    try:
        return _search_legacy(imdb_id, query, languages, limit)
    except Exception as e:
        print(f"[Legendas] busca falhou: {e}")
        return []


def _search_api_v1(imdb_id, query, year, languages, limit):
    params = {"languages": ",".join(l.lower() for l in languages), "order_by": "download_count"}
    if imdb_id:
        params["imdb_id"] = str(imdb_id).replace("tt", "")
    elif query:
        params["query"] = query
        if year:
            params["year"] = year
    else:
        return []

    url = f"{OS_API}/subtitles?{urllib.parse.urlencode(params)}"
    data = _http_json(url, headers={
        "Api-Key": OPENSUBTITLES_API_KEY,
        "User-Agent": "IPTVStreamHub v1.0",
        "Accept": "application/json"
    })

    resultados = []
    for item in (data.get("data") or [])[:limit]:
        attrs = item.get("attributes", {}) or {}
        arquivos = attrs.get("files") or []
        if not arquivos:
            continue
        file_id = arquivos[0].get("file_id")
        idioma = (attrs.get("language") or "?").lower()
        resultados.append({
            "id": f"os1:{file_id}",
            "source": "opensubtitles",
            "name": attrs.get("release") or attrs.get("feature_details", {}).get("title") or "Legenda",
            "language": idioma,
            "language_label": language_label(idioma),
            "downloads": attrs.get("download_count", 0),
            "ref": str(file_id)
        })
    return resultados


LEGACY_LANG = {"pt-br": "pob", "pt": "por", "en": "eng", "es": "spa"}


def _search_legacy(imdb_id, query, languages, limit):
    if imdb_id:
        alvo = f"imdbid-{str(imdb_id).replace('tt', '')}"
    elif query:
        alvo = f"query-{urllib.parse.quote(query)}"
    else:
        return []

    # O endpoint legado responde 400 para lista de idiomas ("multiple values per
    # parameter are not supported"), então consulta-se um idioma por vez.
    data = []
    vistos = set()
    for idioma in languages:
        codigo = LEGACY_LANG.get(idioma.lower(), idioma.lower())
        if codigo in vistos:
            continue
        vistos.add(codigo)

        url = f"{OS_LEGACY}/search/{alvo}/sublanguageid-{codigo}"
        req = urllib.request.Request(url, headers={
            # O endpoint legado exige um User-Agent registrado; este é o de testes
            "User-Agent": "TemporaryUserAgent",
            "Accept": "application/json"
        })
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                parcial = json.loads(resp.read().decode("utf-8", errors="ignore"))
            data.extend(parcial or [])
        except Exception as e:
            print(f"[Legendas] {codigo} falhou: {e}")
            continue

        if len(data) >= limit * 2:
            break

    resultados = []
    for item in (data or [])[:limit * 2]:
        link = item.get("SubDownloadLink")
        if not link:
            continue
        idioma = (item.get("SubLanguageID") or "?").lower()
        resultados.append({
            "id": f"osl:{item.get('IDSubtitleFile')}",
            "source": "opensubtitles_legacy",
            "name": item.get("SubFileName") or item.get("MovieReleaseName") or "Legenda",
            "language": idioma,
            "language_label": language_label(idioma),
            "downloads": int(item.get("SubDownloadsCnt") or 0),
            "ref": link
        })
    resultados.sort(key=lambda r: -r["downloads"])
    return resultados[:limit]


def download_online_subtitle(source, ref):
    """Baixa a legenda escolhida e devolve os bytes já em WebVTT (com cache)."""
    cache_file = _cache_path(f"{source}:{ref}")
    if os.path.exists(cache_file) and time.time() - os.path.getmtime(cache_file) < 30 * 24 * 3600:
        with open(cache_file, "rb") as f:
            return f.read()

    if source == "opensubtitles":
        if not OPENSUBTITLES_API_KEY:
            raise RuntimeError("Baixar por esta fonte exige OPENSUBTITLES_API_KEY.")
        payload = json.dumps({"file_id": int(ref)}).encode("utf-8")
        info = _http_json(f"{OS_API}/download", headers={
            "Api-Key": OPENSUBTITLES_API_KEY,
            "Content-Type": "application/json",
            "User-Agent": "IPTVStreamHub v1.0",
            "Accept": "application/json"
        }, data=payload)
        link = info.get("link")
        if not link:
            raise RuntimeError("OpenSubtitles não devolveu link de download.")
    else:
        link = ref

    req = urllib.request.Request(link, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read()

    # O endpoint legado entrega .gz
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)

    vtt = to_vtt_bytes(raw, link)
    try:
        with open(cache_file, "wb") as f:
            f.write(vtt)
    except Exception:
        pass
    return vtt


def list_all(tid=None, file_index=None, imdb_id=None, title=None, year=None):
    """Junta as legendas do torrent com as do OpenSubtitles, PT-BR na frente."""
    legendas = []
    if tid:
        legendas.extend(list_torrent_subtitles(tid))

    if imdb_id or title:
        legendas.extend(search_online(imdb_id=imdb_id, query=title, year=year))

    prioridade = {"pt-br": 0, "pob": 0, "pt": 1, "por": 1, "en": 2, "eng": 2}
    legendas.sort(key=lambda s: (prioridade.get((s.get("language") or "").lower(), 5),
                                 -int(s.get("downloads") or 0)))
    return legendas
