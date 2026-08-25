"""
Inspeção de Codecs e Metadados de Stream via ffprobe.
"""

import json
import subprocess
from core.config import USER_AGENT

def probe_stream(url, timeout=3.5):
    """
    Executa ffprobe para inspecionar codecs de vídeo/áudio e dimensões.
    """
    try:
        cmd = [
            "ffprobe",
            "-v", "error",
            "-user_agent", USER_AGENT,
            "-show_entries", "stream=codec_type,codec_name,width,height:format=format_name",
            "-of", "json",
            url
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        if res.returncode == 0 and res.stdout:
            data = json.loads(res.stdout)
            streams = data.get("streams", [])
            v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
            a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
            
            return {
                "ok": True,
                "video_codec": v_stream.get("codec_name") if v_stream else None,
                "audio_codec": a_stream.get("codec_name") if a_stream else None,
                "width": v_stream.get("width") if v_stream else None,
                "height": v_stream.get("height") if v_stream else None,
                "has_video": v_stream is not None,
                "has_audio": a_stream is not None,
                "format": data.get("format", {}).get("format_name", "")
            }
    except Exception:
        pass
    return {"ok": False, "has_video": True, "has_audio": True, "video_codec": "unknown"}
