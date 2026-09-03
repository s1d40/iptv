"""
Launcher e Gerenciador de Processos para o reprodutor de mídia MPV externo (WSLg / Linux).
"""

import subprocess
import threading
import os
import signal
from core.config import USER_AGENT

CURRENT_MPV_PROCESS = None
MPV_LOCK = threading.Lock()

def stop_mpv():
    """
    Encerra qualquer instância ativa do MPV gerenciada pelo servidor.
    """
    global CURRENT_MPV_PROCESS
    with MPV_LOCK:
        if CURRENT_MPV_PROCESS:
            try:
                # Tenta terminar o grupo de processos
                os.killpg(os.getpgid(CURRENT_MPV_PROCESS.pid), signal.SIGTERM)
            except Exception:
                try:
                    CURRENT_MPV_PROCESS.terminate()
                except Exception:
                    pass
            CURRENT_MPV_PROCESS = None

        # Garante a limpeza de processos órfãos do mpv
        try:
            subprocess.run(["pkill", "-f", "mpv"], capture_output=True)
        except Exception:
            pass

def launch_mpv_async(stream_url, channel_name="IPTV Stream", subtitle_url=""):
    """
    Inicia o MPV em processo único gerenciado, fechando instâncias anteriores
    e configurando fechamento automático ao término ou erro do stream.
    """
    def _run():
        global CURRENT_MPV_PROCESS
        
        # 1. Encerra qualquer janela anterior do MPV para evitar acúmulo
        stop_mpv()

        try:
            cmd = [
                "mpv",
                f"--title={channel_name}",
                f"--user-agent={USER_AGENT}",
                "--force-window=yes",
                "--idle=no",                     # NÃO fica aberto ocioso
                "--keep-open=no",                # Fecha automaticamente quando o vídeo/transmissão terminar
                "--network-timeout=15",          # Timeout de 15s para conexões lentas
                "--cache=yes",
                "--cache-secs=60",
                "--demuxer-max-bytes=250M",
                "--demuxer-max-back-bytes=100M",
                "--demuxer-readahead-secs=60",
                "--demuxer-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
                "--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
                "--autofit=70%x70%",
                "--slang=por,pob,pt,pt-BR,eng,en",  # Prioriza legendas em Português / Inglês
                "--alang=por,pob,pt,pt-BR,eng,en",  # Prioriza áudio em Português / Inglês
                "--sub-auto=fuzzy",                 # Carrega legendas automaticamente
                "--sub-visibility=yes"
            ]

            # Legenda escolhida na interface web (o MPV baixa direto do servidor)
            if subtitle_url:
                cmd.append(f"--sub-file={subtitle_url}")

            cmd.append(stream_url)

            with MPV_LOCK:
                CURRENT_MPV_PROCESS = subprocess.Popen(
                    cmd,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True
                )
        except Exception as e:
            print(f"Erro ao abrir MPV: {e}")

    threading.Thread(target=_run, daemon=True).start()

def cleanup_all_mpv():
    """
    Função chamada no encerramento do servidor.
    """
    stop_mpv()
