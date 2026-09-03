"""
Subpacote de Torrent do IPTV Hub: engine libtorrent, busca em indexadores
públicos e streaming HTTP com suporte a Range.
"""

from core.torrent.engine import (
    is_available,
    availability_info,
    add_torrent,
    wait_for_metadata,
    has_metadata,
    list_files,
    list_torrents,
    pick_best_video,
    select_file,
    get_status,
    get_file_info,
    prioritize_extra_file,
    remove_torrent,
    shutdown as shutdown_torrents,
    human_size,
    TorrentUnavailable,
    TORRENTS
)
from core.torrent.streamer import (
    serve_torrent_stream,
    build_stream_url,
    is_valid_stream_token,
    STREAM_TOKEN
)
from core.torrent.search import (
    search_movies,
    search_by_imdb,
    popular_movies,
    build_magnet
)
from core.torrent.indexers import (
    search_everywhere,
    top_seeded,
    series_by_imdb,
    yify_smart_search
)
from core.torrent.subtitles import (
    list_all as list_subtitles,
    read_torrent_subtitle,
    download_online_subtitle
)
