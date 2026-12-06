"""Per-mailbox session state and encrypted credentials for the local gateway."""

import hmac
import json
import os
import secrets
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import monotonic, sleep, time

from cryptography.fernet import Fernet


class SessionExpired(Exception):
    pass


def atomic_write(path, content):
    with NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        staged = Path(temporary.name)
        try:
            temporary.write(content)
            temporary.flush()
            os.fsync(temporary.fileno())
            temporary.close()
            staged.replace(path)
        finally:
            temporary.close()
            staged.unlink(missing_ok=True)


@dataclass
class MailSession:
    token: str | None = field(default=None, repr=False)
    sealed_account: bytes | None = field(default=None, repr=False)
    expires_at: float = 0
    can_draft: bool = False
    oauth_token: tuple[str, float] | None = field(default=None, repr=False)
    messages: dict = field(default_factory=dict, repr=False)
    written: set = field(default_factory=set)
    uncertain: set = field(default_factory=set)
    sent: set = field(default_factory=set)
    send_uncertain: set = field(default_factory=set)
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)


class MailSessions:
    def __init__(self, ttl=14 * 86400, clock=None, storage_dir=None):
        self.ttl = ttl
        self.storage_dir = Path(storage_dir) if storage_dir is not None else None
        self.clock = clock if clock is not None else (time if self.storage_dir else monotonic)
        self.key = Fernet.generate_key()
        self.cipher = Fernet(self.key)
        self.account_key = secrets.token_bytes(32)
        self.index_lock = threading.Lock()
        self.by_token = {}
        self.by_account = {}
        self.records = {}
        self.loaded = False

    def _account_id(self, account):
        identity = json.dumps((account[0].casefold(), *account[2:])).encode()
        return hmac.digest(self.account_key, identity, 'sha256')

    def _load(self):
        """Load the vault on first use, with the index lock held."""
        if self.loaded or self.storage_dir is None:
            return
        key_path = self.storage_dir / '.mail-sessions.key'
        vault_path = self.storage_dir / '.mail-sessions.vault'
        if key_path.exists():
            self.key, self.account_key = key_path.read_bytes().split(b'\n', 1)
            self.cipher = Fernet(self.key)
        if vault_path.exists():
            records = json.loads(self.cipher.decrypt(vault_path.read_bytes()))
            now = self.clock()
            active = {token: record for token, record in records.items() if record['expires_at'] > now}
            by_token = {}
            by_account = {}
            for token, record in active.items():
                session = MailSession(token=token, sealed_account=record['sealed_account'].encode(),
                                      expires_at=record['expires_at'], can_draft=record['can_draft'],
                                      written=set(record['written']), uncertain=set(record['uncertain']),
                                      sent=set(record.get('sent', ())), send_uncertain=set(record.get('send_uncertain', ())))
                by_token[token] = session
                by_account[self._account_id(self.credentials(session))] = session
            if active != records:
                self._write(active)
            self.records, self.by_token, self.by_account = active, by_token, by_account
        self.loaded = True

    def _write(self, records):
        self.storage_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        key_path = self.storage_dir / '.mail-sessions.key'
        if not key_path.exists():
            atomic_write(key_path, self.key + b'\n' + self.account_key)
        atomic_write(self.storage_dir / '.mail-sessions.vault',
                     self.cipher.encrypt(json.dumps(records).encode()))

    def _save(self, session, token, sealed=None, expires_at=0, can_draft=False):
        if self.storage_dir is None:
            return
        records = self.records.copy()
        records.pop(session.token, None)
        if token is not None:
            records[token] = {'sealed_account': sealed.decode(), 'expires_at': expires_at,
                              'can_draft': can_draft, 'written': sorted(session.written),
                              'uncertain': sorted(session.uncertain), 'sent': sorted(session.sent),
                              'send_uncertain': sorted(session.send_uncertain)}
        self._write(records)
        self.records = records

    def persist(self, session):
        """Save mail operation state while the mailbox lock is held."""
        with self.index_lock:
            self._save(session, session.token, session.sealed_account, session.expires_at, session.can_draft)

    def open(self, account, can_draft=False, *, oauth_token=None):
        token = secrets.token_urlsafe(32)
        with self.index_lock:
            self._load()
            account_id = self._account_id(account)
            session = self.by_account.setdefault(account_id, MailSession())
        sealed = self.cipher.encrypt(json.dumps(account).encode())
        with session.lock, self.index_lock:
            expires_at = self.clock() + self.ttl
            self._save(session, token, sealed, expires_at, can_draft)
            self.by_token.pop(session.token, None)
            session.messages.clear()
            session.sealed_account = sealed
            session.expires_at = expires_at
            session.token = token
            session.can_draft = can_draft
            session.oauth_token = oauth_token
            self.by_token[token] = session
        return token

    @contextmanager
    def access(self, token, *, touch=True):
        with self.index_lock:
            self._load()
            session = self.by_token.get(token)
        if session is None:
            raise SessionExpired()
        with session.lock:
            if session.token != token:
                raise SessionExpired()
            if self.clock() >= session.expires_at:
                self.revoke(session)
                raise SessionExpired()
            if touch:
                expires_at = self.clock() + self.ttl
                with self.index_lock:
                    self._save(session, token, session.sealed_account, expires_at, session.can_draft)
                    session.expires_at = expires_at
            yield session

    def credentials(self, session):
        return tuple(json.loads(self.cipher.decrypt(session.sealed_account)))

    def revoke(self, session):
        """Called while the mailbox lock is held."""
        with self.index_lock:
            self._save(session, None)
            self.by_token.pop(session.token, None)
        session.token = None
        session.sealed_account = None
        session.expires_at = 0
        session.can_draft = False
        session.oauth_token = None
        session.messages.clear()

    def expire(self):
        with self.index_lock:
            self._load()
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
