import { useEffect, useMemo, useState } from "react";
import {
  Archive, ChevronRight, CircleHelp, Download, FolderOpen, Gauge,
  History, LayoutDashboard, Pause, Play, RefreshCw, Search, Settings,
  Square, Sun, Moon, Trash2,
} from "lucide-react";

type Section = "dashboard" | "new" | "active" | "queue" | "completed" | "failed" | "history" | "settings" | "about";

const sections: { id: Section; label: string; icon: typeof Download }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "new", label: "New Download", icon: Download },
  { id: "active", label: "Active Downloads", icon: Gauge },
  { id: "queue", label: "Download Queue", icon: Archive },
  { id: "completed", label: "Completed", icon: FolderOpen },
  { id: "failed", label: "Failed", icon: CircleHelp },
  { id: "history", label: "History", icon: History },
  { id: "settings", label: "Settings", icon: Settings },
  { id: "about", label: "About", icon: CircleHelp },
];

const formatBytes = (value?: number) => {
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
};

function App() {
  const [section, setSection] = useState<Section>("dashboard");
  const [jobs, setJobs] = useState<TurboFetchJob[]>([]);
  const [engineReady, setEngineReady] = useState(false);
  const [theme, setTheme] = useState(localStorage.getItem("turbofetch-theme") || "dark");
  const [url, setUrl] = useState("");
  const [filename, setFilename] = useState("");
  const [destination, setDestination] = useState(localStorage.getItem("turbofetch-directory") || "");
  const [connections, setConnections] = useState(Number(localStorage.getItem("turbofetch-connections") || 8));
  const [profile, setProfile] = useState("balanced");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("turbofetch-theme", theme);
  }, [theme]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        setEngineReady(await window.turboFetch.engine.health());
        const next = await window.turboFetch.engine.jobs();
        if (active) setJobs(next);
      } catch {
        if (active) setEngineReady(false);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const totals = useMemo(() => ({
    total: jobs.length,
    active: jobs.filter((job) => ["downloading", "queued", "connecting", "retrying"].includes(job.status?.toLowerCase())).length,
    completed: jobs.filter((job) => job.status?.toLowerCase() === "completed").length,
    failed: jobs.filter((job) => job.status?.toLowerCase() === "failed").length,
  }), [jobs]);

  const chooseDirectory = async () => {
    const result = await window.turboFetch.native.selectDirectory();
    if (result) {
      setDestination(result);
      localStorage.setItem("turbofetch-directory", result);
    }
  };

  const startDownload = async () => {
    if (!url.trim()) {
      setNotice("Enter an HTTP or HTTPS download URL.");
      return;
    }
    try {
      const response = await window.turboFetch.engine.create({
        url: url.trim(),
        filename: filename.trim() || undefined,
        destination_dir: destination || undefined,
        profile,
        chunk_mode: "automatic",
        requested_chunks: connections,
        duplicate_action: "rename",
      });
      setJobs((current) => [response.job, ...current]);
      setUrl("");
      setFilename("");
      setSection("active");
      setNotice("Download added to the queue.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not start download.");
    }
  };

  const runAction = async (job: TurboFetchJob, action: string) => {
    try {
      await window.turboFetch.engine.action(job.id, action);
      setNotice(`${action.replace("-", " ")} requested.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Action failed.");
    }
  };

  const visibleJobs = useMemo(() => {
    if (section === "active") return jobs.filter((job) => ["downloading", "connecting", "retrying", "paused"].includes(job.status?.toLowerCase()));
    if (section === "queue") return jobs.filter((job) => job.status?.toLowerCase() === "queued");
    if (section === "completed") return jobs.filter((job) => job.status?.toLowerCase() === "completed");
    if (section === "failed") return jobs.filter((job) => job.status?.toLowerCase() === "failed");
    if (section === "history") return jobs;
    return [];
  }, [section, jobs]);

  const jobCard = (job: TurboFetchJob) => {
    const downloaded = job.downloaded_bytes || 0;
    const total = job.total_bytes || 0;
    const progress = total ? Math.min(100, Math.round(downloaded / total * 100)) : 0;
    const status = job.status?.toLowerCase();
    return (
      <article className="job-card" key={job.id}>
        <div className="job-icon"><Download size={20} /></div>
        <div className="job-main">
          <div className="job-title-row"><strong>{job.filename}</strong><span className={`status ${status}`}>{job.status}</span></div>
          <div className="progress"><span style={{ width: `${progress}%` }} /></div>
          <div className="job-meta">
            <span>{formatBytes(downloaded)} / {total ? formatBytes(total) : "Unknown"}</span>
            <span>{progress}%</span>
            <span>{job.effective_chunks || connections} connections</span>
          </div>
        </div>
        <div className="job-actions">
          {["downloading", "connecting", "retrying"].includes(status) && <button title="Pause" onClick={() => runAction(job, "pause")}><Pause size={17} /></button>}
          {status === "paused" && <button title="Resume" onClick={() => runAction(job, "resume")}><Play size={17} /></button>}
          {status === "failed" && <button title="Retry" onClick={() => runAction(job, "restart")}><RefreshCw size={17} /></button>}
          {status === "completed" && <button title="Open file" onClick={() => window.turboFetch.native.openPath(job.organized_path || `${job.destination_dir}\\${job.filename}`)}><FolderOpen size={17} /></button>}
          <button title="Cancel" onClick={() => runAction(job, "cancel")}><Square size={16} /></button>
        </div>
      </article>
    );
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><img className="brand-logo" src="/TurboFetch%20Rocket%20Logo.png" alt="" /><div><strong>TurboFetch</strong><small>Local download manager</small></div></div>
        <nav>
          {sections.map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={section === item.id ? "active" : ""} onClick={() => setSection(item.id)}><Icon size={18} /><span>{item.label}</span></button>;
          })}
        </nav>
        <div className="engine-state"><span className={engineReady ? "ready" : "stopped"} /><div><strong>{engineReady ? "Engine ready" : "Engine offline"}</strong><small>Local only</small></div></div>
      </aside>
      <main>
        <header>
          <div><h1>{sections.find((item) => item.id === section)?.label}</h1></div>
          <div className="header-actions">
            <button className="icon-button" title="Toggle theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</button>
            <button className="icon-button" title="Search"><Search size={18} /></button>
          </div>
        </header>
        <div className="content">
          {notice && <div className="notice">{notice}<button onClick={() => setNotice("")}>×</button></div>}
          {section === "dashboard" && (
            <>
              <div className="stats-grid">
                {[["Total downloads", totals.total, "all"], ["Active", totals.active, "running"], ["Completed", totals.completed, "done"], ["Failed", totals.failed, "attention"]].map(([label, value, kind]) => (
                  <article className="stat-card" key={String(label)}><span>{String(label)}</span><strong>{String(value)}</strong><small className={String(kind)}>{String(kind)}</small></article>
                ))}
              </div>
              <section className="panel"><div className="panel-heading"><h2>Recent downloads</h2><button onClick={() => setSection("history")}>View all <ChevronRight size={16} /></button></div>{jobs.slice(0, 6).map(jobCard)}{!jobs.length && <div className="empty">No downloads yet.</div>}</section>
            </>
          )}
          {section === "new" && (
            <section className="panel form-panel">
              <label>Download URL<input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/file.zip" /></label>
              <div className="form-grid">
                <label>Filename (optional)<input value={filename} onChange={(event) => setFilename(event.target.value)} placeholder="Automatic" /></label>
                <label>Destination<div className="directory-field"><input value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="Your Downloads folder" /><button onClick={chooseDirectory}>Browse</button></div></label>
              </div>
              <div className="form-grid">
                <label>Profile<select value={profile} onChange={(event) => setProfile(event.target.value)}><option value="maximum">Maximum Speed</option><option value="balanced">Balanced</option><option value="single">Single stream</option></select></label>
                <label>Connections<select value={connections} onChange={(event) => { setConnections(Number(event.target.value)); localStorage.setItem("turbofetch-connections", event.target.value); }}>{[1,2,4,8,16,32,64].map((count) => <option key={count} value={count}>{count}</option>)}</select></label>
              </div>
              <button className="primary" onClick={startDownload}><Download size={18} /> Start download</button>
            </section>
          )}
          {["active", "queue", "completed", "failed", "history"].includes(section) && (
            <section className="panel"><div className="panel-heading"><h2>{jobsVisibleLabel(section)}</h2><span>{visibleJobs.length} items</span></div>{visibleJobs.map(jobCard)}{!visibleJobs.length && <div className="empty">No downloads in this section.</div>}</section>
          )}
          {section === "settings" && (
            <section className="panel form-panel">
              <h2>Preferences</h2>
              <label>Default destination<div className="directory-field"><input value={destination} onChange={(event) => setDestination(event.target.value)} /><button onClick={chooseDirectory}>Browse</button></div></label>
              <label>Theme<select value={theme} onChange={(event) => setTheme(event.target.value)}><option value="dark">Dark</option><option value="light">Light</option></select></label>
              <button className="primary" onClick={() => window.turboFetch.engine.settings({ max_concurrent_downloads: 4 })}>Apply engine settings</button>
            </section>
          )}
          {section === "about" && (
            <section className="panel about"><img className="about-logo" src="/TurboFetch%20Rocket%20Logo.png" alt="TurboFetch rocket logo" /><h2>TurboFetch</h2><p>Local Windows download manager powered by the TurboFetch Python engine.</p><p className="muted">Built by mr_techniques</p><p className="muted">Authentication-free. No cloud backend or external Python runtime in packaged builds.</p></section>
          )}
        </div>
      </main>
    </div>
  );
}

function jobsVisibleLabel(section: Section) {
  return sections.find((item) => item.id === section)?.label || "Downloads";
}

export default App;
