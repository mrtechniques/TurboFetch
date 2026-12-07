import React, { useEffect, useState } from 'react';

export function AboutScreen() {
  const [openApiPreview, setOpenApiPreview] = useState<string>('');

  useEffect(() => {
    fetch('/api/v1/openapi.json')
      .then((res) => res.json())
      .then((data) => setOpenApiPreview(JSON.stringify(data, null, 2)))
      .catch(() => setOpenApiPreview('OpenAPI schema unavailable'));
  }, []);

  return (
    <div className="max-w-4xl space-y-6">
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-3">
        <h2 className="text-2xl font-bold text-[var(--tf-text)]">TURBOFETCH</h2>
        <p className="text-sm text-[var(--tf-accent)] font-medium">Download Faster. Go Further.</p>
        <p className="text-sm text-[var(--tf-text-secondary)] leading-relaxed max-w-2xl">
          TURBOFETCH is a cross-platform high-speed download manager designed around a strict direct-to-device transport architecture. Files travel directly from origin servers to your Windows, Android, or local Python engine without ever routing payloads through the central Instabox.sh synchronization server.
        </p>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">A. TurboFetch Core</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            Python 3 + asyncio + aiohttp/httpx + SQLite local engine. Executes parallel HTTP Range requests, Content-Range validation, ETag/Last-Modified resume verification, adaptive 4–64 / 4–16 scaling, and SHA-256 verification.
          </p>
        </div>
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">B. TurboFetch Server</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            FastAPI + SQLAlchemy (PostgreSQL-ready / SQLite dev) hosted on Instabox.sh VPS. Handles device Bearer tokens, SSRF-guarded URL inspection, WebSocket live updates, and queue synchronization.
          </p>
        </div>
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">C. TurboFetch Desktop</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            Flutter Windows shell spawning the local Python TurboFetch Core daemon via loopback IPC (127.0.0.1:47820) with native file pickers and system notifications.
          </p>
        </div>
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">D. TurboFetch Mobile</h3>
          <p className="text-xs text-[var(--tf-text-secondary)] leading-relaxed">
            Flutter Android client backed by native Kotlin ForegroundService, WorkManager recovery, persistent progress notifications, and battery-aware Balanced profile execution.
          </p>
        </div>
      </div>

      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-[var(--tf-text)]">
            Live Control Plane OpenAPI 3.1 Specification
          </h3>
          <span className="text-xs font-mono text-[var(--tf-text-secondary)]">
            /api/v1/openapi.json
          </span>
        </div>
        <pre className="p-4 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] text-xs font-mono text-[var(--tf-text)] overflow-x-auto max-h-72">
          {openApiPreview}
        </pre>
      </section>
    </div>
  );
}
