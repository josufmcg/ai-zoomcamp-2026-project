"""Per-tenant database engine cache (see docs/multitenancy.md).

Each tenant is backed by its own database, so each needs its own SQLAlchemy
:class:`~sqlalchemy.engine.Engine`. Creating an engine per request would be
wasteful and would defeat connection pooling, so engines are created **lazily**
on first use and cached by tenant slug.

The cache is deliberately small and structured so an LRU eviction policy can be
added later to cap memory on a small VPS (evict idle tenants and dispose their
pools). For now it keeps every engine it creates and disposes them all on
application shutdown.

Engines are created with a **bounded pool** (``pool_size`` / ``max_overflow``)
so a single tenant cannot exhaust PostgreSQL connections. In production
PgBouncer sits in front of PostgreSQL, so these pools stay small.
"""

from __future__ import annotations

from sqlalchemy.engine import Engine

from app.database import create_db_engine


class TenantEngineCache:
    """Lazily create and cache one engine per tenant slug."""

    def __init__(
        self,
        *,
        pool_size: int | None = None,
        max_overflow: int | None = None,
        echo: bool = False,
    ) -> None:
        self._pool_size = pool_size
        self._max_overflow = max_overflow
        self._echo = echo
        self._engines: dict[str, Engine] = {}

    def get(self, slug: str, database_url: str) -> Engine:
        """Return the engine for ``slug``, creating it on first use.

        The ``database_url`` is only consulted the first time a slug is seen;
        later calls return the cached engine even if the URL differs, so a
        tenant's pool is stable for the process lifetime.
        """
        engine = self._engines.get(slug)
        if engine is None:
            engine = create_db_engine(
                database_url,
                echo=self._echo,
                pool_size=self._pool_size,
                max_overflow=self._max_overflow,
            )
            self._engines[slug] = engine
        return engine

    def __contains__(self, slug: object) -> bool:
        return slug in self._engines

    def __len__(self) -> int:
        return len(self._engines)

    @property
    def slugs(self) -> list[str]:
        """The slugs with a cached engine, in insertion order."""
        return list(self._engines)

    def dispose(self, slug: str) -> None:
        """Dispose and forget the engine for ``slug``, if any."""
        engine = self._engines.pop(slug, None)
        if engine is not None:
            engine.dispose()

    def dispose_all(self) -> None:
        """Dispose every cached engine. Safe to call more than once."""
        for engine in self._engines.values():
            engine.dispose()
        self._engines.clear()
