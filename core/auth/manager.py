"""
Módulo de Autenticação Segura para IPTV Stream Hub & Cinema VOD.
"""

import os
import json
import time
import secrets
import hashlib
from core.config import DATA_DIR

USERS_FILE = os.path.join(DATA_DIR, "users.json")
SESSIONS_FILE = os.path.join(DATA_DIR, "sessions.json")

SESSION_TTL = 30 * 24 * 3600  # 30 dias

# Memória de sessões ativas {token: {"email": email, "name": name, "expires": timestamp}}
ACTIVE_SESSIONS = {}

def hash_password(password: str, salt: bytes = None) -> tuple:
    if salt is None:
        salt = secrets.token_bytes(16)
    hashed = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 100000)
    return hashed.hex(), salt.hex()

def verify_password(password: str, hashed_hex: str, salt_hex: str) -> bool:
    salt = bytes.fromhex(salt_hex)
    computed, _ = hash_password(password, salt)
    return secrets.compare_digest(computed, hashed_hex)

def init_default_users():
    """
    Inicializa os usuários autorizados padrão com senhas seguras se o arquivo não existir.
    """
    if os.path.exists(USERS_FILE):
        try:
            with open(USERS_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass

    default_creds = [
        {"email": "sidneifelipe9@gmail.com", "name": "Sidnei", "pass": "pGfUGU@HNE7J"},
        {"email": "andrefelicissimo@gmail.com", "name": "André", "pass": "kP6oZeJem7tv"}
    ]

    users = {}
    for item in default_creds:
        h, s = hash_password(item["pass"])
        users[item["email"].lower()] = {
            "email": item["email"].lower(),
            "name": item["name"],
            "hash": h,
            "salt": s,
            "created_at": time.time()
        }

    save_users(users)
    return users

def load_users():
    if os.path.exists(USERS_FILE):
        try:
            with open(USERS_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return init_default_users()

def save_users(users):
    with open(USERS_FILE, "w", encoding="utf-8") as f:
        json.dump(users, f, ensure_ascii=False, indent=2)

def load_sessions():
    global ACTIVE_SESSIONS
    if os.path.exists(SESSIONS_FILE):
        try:
            with open(SESSIONS_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                now = time.time()
                ACTIVE_SESSIONS = {k: v for k, v in data.items() if v.get("expires", 0) > now}
                return
        except Exception:
            pass
    ACTIVE_SESSIONS = {}

def save_sessions():
    try:
        with open(SESSIONS_FILE, "w", encoding="utf-8") as f:
            json.dump(ACTIVE_SESSIONS, f, ensure_ascii=False)
    except Exception:
        pass

def authenticate(email: str, password: str):
    """
    Verifica email e senha e retorna token de sessão se válido.
    """
    if not email or not password:
        return None, "Email e senha são obrigatórios"

    users = load_users()
    email_clean = email.strip().lower()
    user = users.get(email_clean)

    if not user or not verify_password(password.strip(), user.get("hash", ""), user.get("salt", "")):
        return None, "Email ou senha incorretos"

    token = secrets.token_hex(32)
    expires = time.time() + SESSION_TTL
    session_data = {
        "email": user["email"],
        "name": user["name"],
        "expires": expires
    }

    ACTIVE_SESSIONS[token] = session_data
    save_sessions()
    return {"token": token, "user": session_data}, None

def validate_token(token: str):
    if not token:
        return None

    session = ACTIVE_SESSIONS.get(token)
    if not session:
        load_sessions()
        session = ACTIVE_SESSIONS.get(token)

    if not session:
        return None

    if time.time() > session.get("expires", 0):
        ACTIVE_SESSIONS.pop(token, None)
        save_sessions()
        return None

    return session

def logout(token: str):
    if token in ACTIVE_SESSIONS:
        ACTIVE_SESSIONS.pop(token, None)
        save_sessions()
        return True
    return False

def get_token_from_request(handler) -> str:
    # 1. Header Authorization: Bearer <token>
    auth_hdr = handler.headers.get("Authorization", "")
    if auth_hdr.startswith("Bearer "):
        return auth_hdr[7:].strip()

    # 2. Cookie: iptv_session=<token>
    cookie_hdr = handler.headers.get("Cookie", "")
    if cookie_hdr:
        for cookie in cookie_hdr.split(";"):
            parts = cookie.strip().split("=", 1)
            if len(parts) == 2 and parts[0] == "iptv_session":
                return parts[1].strip()

    # 3. Query string: ?token=<token>
    # (Para streams HLS/video que são abertos via tags HTML como <img> ou <video>)
    if hasattr(handler, "path") and "token=" in handler.path:
        import urllib.parse
        parsed = urllib.parse.urlparse(handler.path)
        qs = urllib.parse.parse_qs(parsed.query)
        tok_list = qs.get("token", [])
        if tok_list:
            return tok_list[0].strip()

    return ""

def is_authorized(handler) -> bool:
    token = get_token_from_request(handler)
    if not token:
        return False
    return validate_token(token) is not None

# Carrega sessões e inicializa usuários no boot
init_default_users()
load_sessions()
