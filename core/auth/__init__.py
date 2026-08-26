"""
Subpacote de Autenticação Segura.
"""

from core.auth.manager import (
    authenticate,
    validate_token,
    logout,
    is_authorized,
    get_token_from_request,
    load_users,
    save_users,
    init_default_users
)
