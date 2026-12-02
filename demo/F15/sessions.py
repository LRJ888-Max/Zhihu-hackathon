"""Per-mailbox session state and encrypted credentials for the local gateway."""

import hmac
import json
import secrets
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from time import monotonic, sleep

from cryptography.fernet import Fernet


class SessionExpired(Exception):
    pass


@dataclass
class MailSession:
    token: str | None = field(default=None, repr=False)
    sealed_account: bytes | None = field(default=None, repr=False)
    expires_at: float = 0
    messages: dict = field(default_factory=dict, repr=False)
    written: set = field(default_factory=set)
    uncertain: set = field(default_factory=set)
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)


class MailSessions:
    def __init__(self, ttl=2 * 3600, clock=monotonic):
        self.ttl = ttl
        self.clock = clock
        self.cipher = Fernet(Fernet.generate_key())
        self.account_key = secrets.token_bytes(32)
        self.index_lock = threading.Lock()
        self.by_token = {}
        self.by_account = {}

    def open(self, account):
        identity = json.dumps((account[0].casefold(), *account[2:])).encode()
        account_id = hmac.digest(self.account_key, identity, 'sha256')
        token = secrets.token_urlsafe(32)
        sealed = self.cipher.encrypt(json.dumps(account).encode())
        with self.index_lock:
            session = self.by_account.setdefault(account_id, MailSession())
        with session.lock:
            self.revoke(session)
            session.sealed_account = sealed
            session.expires_at = self.clock() + self.ttl
            session.token = token
            with self.index_lock:
                self.by_token[token] = session
        return token

    @contextmanager
    def access(self, token):
        with self.index_lock:
            session = self.by_token.get(token)
        if session is None:
            raise SessionExpired()
        with session.lock:
            if session.token != token:
                raise SessionExpired()
            if self.clock() >= session.expires_at:
                self.revoke(session)
                raise SessionExpired()
            yield session

    def credentials(self, session):
        return tuple(json.loads(self.cipher.decrypt(session.sealed_account)))

    def revoke(self, session):
        """Called while the mailbox lock is held."""
        with self.index_lock:
            self.by_token.pop(session.token, None)
        session.token = None
        session.sealed_account = None
        session.expires_at = 0
        session.messages.clear()

    def expire(self):
        with self.index_lock:
            active = list(self.by_token.items())
        for token, session in active:
            if not session.lock.acquire(blocking=False):
                continue
            try:
                if session.token == token and self.clock() >= session.expires_at:
                    self.revoke(session)
            finally:
                session.lock.release()

    def expire_forever(self):
        while True:
            sleep(60)
            self.expire()
