"""
Subpacote Nossa TV - Catálogo Verificado e Scheduler Automático de 8 Horas.
"""

from core.tv.categorizer import clean_channel_name, categorize_channel, CATEGORIES
from core.tv.deduplicator import normalize_key, group_channels_by_entity
from core.tv.acervo import (
    get_acervo,
    save_acervo,
    ingest_raw_channels,
    record_stream_check,
    get_streams_to_probe,
    get_acervo_summary,
    get_curated_catalog
)
from core.tv.scheduler import (
    get_tv_catalog,
    get_tv_status,
    run_tv_catalog_sync,
    trigger_tv_sync,
    start_tv_scheduler
)
