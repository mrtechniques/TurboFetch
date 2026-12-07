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
      <section className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-6 space-y-3">
        <h2 className="font-display text-2xl font-bold text-slate-100">TURBOFETCH</h2>
        <p className="text-sm text-cyan-300 font-medium">Download Faster. Go Further.</p>
        <p className="text-sm text-slate-300 leading-relaxed max-w-2xl">
          TURBOFETCH is a cross-platform high-speed download manager designed around a strict direct-to-device transport architecture. Files travel directly from origin servers to your Windows, Android, or local Python engine without ever routing payloads through the central Instabox.sh synchronization server.
        </p>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5 space-y-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">A. TurboFetch Core</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Python 3 + asyncio + aiohttp/httpx + SQLite local engine. Executes parallel HTTP Range requests, Content-Range validation, ETag/Last-Modified resume verification, adaptive 4–64 / 4–16 scaling, and SHA-256 verification.
          </p>
        </div>
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5 space-y-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">B. TurboFetch Server</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            FastAPI + SQLAlchemy (PostgreSQL-ready / SQLite dev) hosted on Instabox.sh VPS. Handles device Bearer tokens, SSRF-guarded URL inspection, WebSocket live updates, and queue synchronization.
          </p>
        </div>
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5 space-y-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">C. TurboFetch Desktop</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Flutter Windows shell spawning the local Python TurboFetch Core daemon via loopback IPC (127.0.0.1:47820) with native file pickers and system notifications.
          </p>
        </div>
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5 space-y-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">D. TurboFetch Mobile</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Flutter Android client backed by native Kotlin ForegroundService, WorkManager recovery, persistent progress notifications, and battery-aware Balanced profile execution.
          </p>
        </div>
      </div>

      <section className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-slate-100">
            Live Control Plane OpenAPI 3.1 Specification
          </h3>
          <span className="text-xs font-mono text-slate-400">/api/v1/openapi.json</span>
        </div>
        <pre className="p-4 rounded-lg bg-[#070D1A] border border-[#1E2E4E] text-xs font-mono text-slate-300 overflow-x-auto max-h-72">
          {openApiPreview}
        </pre>
      </section>
    </div>
  );
}
