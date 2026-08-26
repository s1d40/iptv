"""
Proxy HLS e MPEG-TS Resiliente a Redirecionamentos e CORS.
"""

import urllib.request
import urllib.parse
import re
import time
from core.config import USER_AGENT

def handle_proxy_request(target_url, client_headers=None, max_retries=2):
    """
    Executa a requisição ao servidor transmissor com User-Agent adequado,
    resolve a URL canônica após redirecionamentos (ex: jmp2.uk -> stitcher.pluto.tv)
    e reescreve todos os caminhos relativos e tags de mídia HLS (#EXT-X-MEDIA).
    """
    if client_headers is None:
        client_headers = {}

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "*/*"
    }
    if "Range" in client_headers:
        headers["Range"] = client_headers["Range"]

    req = urllib.request.Request(target_url, headers=headers)
    
    last_err = None
    status_code = 200
    content_type = "application/octet-stream"
    raw_data = b""
    canonical_url = target_url
    canonical_base = target_url.rsplit("/", 1)[0] + "/"
    is_hls = False

    for attempt in range(max_retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                status_code = resp.status
                content_type = resp.headers.get("Content-Type", "application/octet-stream")
                raw_data = resp.read()

                canonical_url = resp.geturl()
                canonical_base = canonical_url.rsplit("/", 1)[0] + "/"

                is_hls = (
                    "mpegurl" in content_type.lower() or
                    canonical_url.endswith(".m3u8") or
                    target_url.endswith(".m3u8") or
                    raw_data.startswith(b"#EXTM3U")
                )
                break
        except Exception as err:
            last_err = err
            if attempt < max_retries:
                time.sleep(0.15 * (attempt + 1))
                continue
            raise last_err

    if is_hls:
        text = raw_data.decode("utf-8", errors="ignore")
        new_lines = []

        def rewrite_uri_match(match):
            orig_uri = match.group(1)
            abs_uri = urllib.parse.urljoin(canonical_base, orig_uri)
            return f'URI="/api/proxy?url={urllib.parse.quote(abs_uri, safe="")}"'

        for l in text.splitlines():
            l_strip = l.strip()
            if not l_strip:
                continue
            
            # 1) Linha com tag HLS de metadados contendo URI="..."
            if l_strip.startswith("#"):
                if 'URI="' in l_strip:
                    rewritten_line = re.sub(r'URI="([^"]+)"', rewrite_uri_match, l_strip)
                    new_lines.append(rewritten_line)
                else:
                    new_lines.append(l_strip)
            # 2) Linha com URL direta de segmento ou sub-playlist
            else:
                abs_url = urllib.parse.urljoin(canonical_base, l_strip)
                proxied_url = f"/api/proxy?url={urllib.parse.quote(abs_url, safe='')}"
                new_lines.append(proxied_url)

        raw_data = "\n".join(new_lines).encode("utf-8")
        content_type = "application/vnd.apple.mpegurl"
    else:
        if target_url.endswith(".ts") or canonical_url.endswith(".ts"):
            content_type = "video/mp2t"

    return status_code, content_type, raw_data
