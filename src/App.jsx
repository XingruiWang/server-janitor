import { useState, useEffect, useRef, useCallback } from "react";

const CATEGORIES = {
  log:       { color: "#f59e0b", icon: "📋" },
  temp:      { color: "#6366f1", icon: "🗑️" },
  cache:     { color: "#8b5cf6", icon: "💾" },
  backup:    { color: "#3b82f6", icon: "📦" },
  orphan:    { color: "#ef4444", icon: "👻" },
  duplicate: { color: "#ec4899", icon: "📄" },
};

const RISK_COLORS = {
  safe:   "#22c55e",
  low:    "#84cc16",
  medium: "#f59e0b",
  high:   "#ef4444",
};

const PRESETS = [
  { label: "Web Server",     dir: "/var/www/html /var/log/nginx /tmp",     rules: "logs older than 7d, temp files, compiled assets cache" },
  { label: "Dev Machine",    dir: "/tmp ~/.cache /var/tmp",                 rules: "pip cache, .DS_Store, *.pyc files, temp files older than 3 days" },
  { label: "Database Server",dir: "/var/lib/mysql /var/log /tmp",           rules: "old binary logs, audit logs > 30d, temp tablespace files" },
  { label: "CI/CD Runner",   dir: "/tmp /var/cache/apt /var/log",           rules: "old build artifacts, apt cache, logs older than 7 days" },
];

function GlitchTitle({ text }) {
  const [glitch, setGlitch] = useState(false);
  useEffect(() => {
    const t = setInterval(() => {
      setGlitch(true);
      setTimeout(() => setGlitch(false), 120);
    }, 4000 + Math.random() * 3000);
    return () => clearInterval(t);
  }, []);
  return (
    <span style={{
      fontFamily: "'Courier New', monospace",
      fontSize: "2rem",
      fontWeight: 900,
      color: "#00ff41",
      letterSpacing: "0.25em",
      textShadow: glitch
        ? "2px 0 #ff0080, -2px 0 #00ffff"
        : "0 0 20px rgba(0,255,65,0.8), 0 0 40px rgba(0,255,65,0.4)",
      transform: glitch ? "skewX(-2deg)" : "none",
      display: "inline-block",
      transition: "text-shadow 0.1s",
    }}>
      {text}
    </span>
  );
}

function ProgressBar({ value, max, color = "#00ff41" }) {
  const pct = max ? Math.min((value / max) * 100, 100) : 0;
  return (
    <div style={{ height: 6, background: "rgba(0,255,65,0.1)", borderRadius: 3, overflow: "hidden", border: "1px solid rgba(0,255,65,0.2)" }}>
      <div style={{
        height: "100%", width: `${pct}%`, background: color,
        boxShadow: `0 0 8px ${color}`,
        transition: "width 0.4s ease",
      }} />
    </div>
  );
}

function ScanLine() {
  return (
    <div style={{
      position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
      background: "repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,255,65,0.012) 2px, rgba(0,255,65,0.012) 4px)",
      pointerEvents: "none", zIndex: 1,
    }} />
  );
}

const LOG_COLORS = {
  system:  "#00ff41",
  info:    "#7dd3fc",
  success: "#4ade80",
  error:   "#f87171",
  warn:    "#fbbf24",
  tool:    "#c084fc",
};

export default function App() {
  const [dir, setDir]                   = useState("/var/log /tmp /var/cache");
  const [rules, setRules]               = useState("logs older than 7 days, temp files, pip cache, .DS_Store");
  const [phase, setPhase]               = useState("idle");
  const [scanData, setScanData]         = useState(null);
  const [logs, setLogs]                 = useState([]);
  const [selectedFiles, setSelectedFiles] = useState(new Set());
  const [scanProgress, setScanProgress] = useState(0);
  const [cleanResult, setCleanResult]   = useState(null);
  const logRef = useRef(null);

  const addLog = useCallback((msg, type = "info") => {
    const ts = new Date().toLocaleTimeString("en-US", { hour12: false });
    setLogs(l => [...l, { msg, type, ts }]);
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  // Animate progress during scan
  useEffect(() => {
    if (phase === "scanning") {
      setScanProgress(0);
      const t = setInterval(() => {
        setScanProgress(p => {
          if (p >= 85) { clearInterval(t); return 85; }
          return p + Math.random() * 5;
        });
      }, 300);
      return () => clearInterval(t);
    }
    if (phase === "confirm") setScanProgress(100);
  }, [phase]);

  const handleSseEvent = useCallback((event) => {
    switch (event.type) {
      case "tool_call": {
        const inputStr = JSON.stringify(event.input || {});
        addLog(`>> Claude → ${event.tool}(${inputStr})`, "tool");
        break;
      }
      case "tool_result":
        addLog(`   ↳ ${event.tool}: ${event.summary}`, "system");
        break;
      case "done":
        setScanData(event.result);
        setSelectedFiles(new Set(
          (event.result.files || [])
            .filter(f => f.risk !== "high")
            .map(f => f.path)
        ));
        setPhase("confirm");
        setScanProgress(100);
        addLog(`[DONE] Scan complete — ${event.result.scan_summary?.junk_files_found ?? 0} junk files (${(event.result.scan_summary?.total_size_mb ?? 0).toFixed(1)} MB)`, "success");
        break;
      case "error":
        addLog(`[ERR] ${event.message}`, "error");
        setPhase("error");
        break;
      default:
        break;
    }
  }, [addLog]);

  const runScan = async () => {
    if (!dir.trim()) return;
    setPhase("scanning");
    setLogs([]);
    setScanData(null);
    setSelectedFiles(new Set());
    setCleanResult(null);

    addLog("[INIT] Server Janitor v1.0.0 — CLAUDE AGENT MODE", "system");
    addLog(`[SCAN] Target directories: ${dir}`, "info");
    addLog(`[RULE] Cleanup rules: ${rules}`, "info");
    addLog("[CONN] Connecting to Claude tool-use agent...", "info");

    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ directories: dir, rules }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        addLog(`[ERR] ${err.error}`, "error");
        setPhase("error");
        return;
      }

      // Read SSE stream
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("data: ")) {
            try {
              const event = JSON.parse(line.slice(6));
              handleSseEvent(event);
            } catch {
              // malformed event, skip
            }
          }
        }
      }
    } catch (e) {
      addLog(`[ERR] Network error: ${e.message}`, "error");
      setPhase("error");
    }
  };

  const runClean = async () => {
    if (selectedFiles.size === 0) return;
    setPhase("cleaning");
    addLog(`[EXEC] Starting cleanup — ${selectedFiles.size} files selected`, "system");

    // Replay cleanup_log for atmosphere
    const cleanLogs = scanData?.cleanup_log || [];
    for (const line of cleanLogs) {
      await new Promise(r => setTimeout(r, 60 + Math.random() * 100));
      addLog(line, line.includes("[OK]") ? "success" : "info");
    }

    try {
      const res = await fetch("/api/clean", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: Array.from(selectedFiles) }),
      });
      const data = await res.json();
      setCleanResult(data);

      addLog("", "info");
      addLog(`[COMPLETE] ✓ ${data.deleted} files deleted, ${data.failed} failed`, "success");
      if (scanData?.recommendation) addLog(`[NOTE] ${scanData.recommendation}`, "warn");
    } catch (e) {
      addLog(`[ERR] Clean failed: ${e.message}`, "error");
    }

    setPhase("done");
  };

  const toggleFile = (filePath) => {
    setSelectedFiles(prev => {
      const n = new Set(prev);
      n.has(filePath) ? n.delete(filePath) : n.add(filePath);
      return n;
    });
  };

  const totalSelected = scanData?.files
    ?.filter(f => selectedFiles.has(f.path))
    .reduce((a, f) => a + (f.size_mb || 0), 0) ?? 0;

  return (
    <div style={{
      minHeight: "100vh",
      background: "#050a05",
      color: "#00ff41",
      fontFamily: "'Courier New', Courier, monospace",
      position: "relative",
      overflow: "hidden",
    }}>
      <ScanLine />

      {/* Grid background */}
      <div style={{
        position: "fixed", inset: 0,
        backgroundImage: "linear-gradient(rgba(0,255,65,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(0,255,65,0.04) 1px, transparent 1px)",
        backgroundSize: "40px 40px",
        pointerEvents: "none",
      }} />

      <div style={{ maxWidth: 1000, margin: "0 auto", padding: "32px 24px", position: "relative", zIndex: 2 }}>

        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: 40 }}>
          <div style={{ fontSize: "0.7rem", color: "rgba(0,255,65,0.5)", letterSpacing: "0.4em", marginBottom: 8 }}>
            ◈ POWERED BY ANTHROPIC CLAUDE TOOL-USE AGENT ◈
          </div>
          <GlitchTitle text="SERVER JANITOR" />
          <div style={{ fontSize: "0.75rem", color: "rgba(0,255,65,0.6)", marginTop: 6, letterSpacing: "0.15em" }}>
            REAL FILESYSTEM ANALYSIS &amp; CLEANUP — v1.0.0
          </div>
          <div style={{
            display: "inline-block", marginTop: 12, padding: "3px 14px",
            border: "1px solid rgba(0,255,65,0.3)", borderRadius: 2,
            fontSize: "0.65rem", color: "rgba(0,255,65,0.5)", letterSpacing: "0.2em",
          }}>
            {phase === "idle"     && "● STANDBY"}
            {phase === "scanning" && "◉ CLAUDE AGENT SCANNING..."}
            {phase === "confirm"  && "◈ AWAITING CONFIRMATION"}
            {phase === "cleaning" && "▶ EXECUTING CLEANUP"}
            {phase === "done"     && "✓ OPERATION COMPLETE"}
            {phase === "error"    && "✗ AGENT ERROR"}
          </div>
        </div>

        {/* Input Panel */}
        {(phase === "idle" || phase === "error") && (
          <div style={{
            border: "1px solid rgba(0,255,65,0.3)",
            background: "rgba(0,255,65,0.03)",
            padding: 24, marginBottom: 24,
          }}>
            <div style={{ fontSize: "0.7rem", color: "rgba(0,255,65,0.5)", letterSpacing: "0.2em", marginBottom: 16 }}>
              ─── MISSION PARAMETERS ───────────────────────────────
            </div>

            {/* Presets */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: "0.65rem", color: "rgba(0,255,65,0.5)", marginBottom: 8, letterSpacing: "0.15em" }}>
                QUICK PRESETS:
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {PRESETS.map(p => (
                  <button key={p.label}
                    onClick={() => { setDir(p.dir); setRules(p.rules); }}
                    style={{
                      padding: "5px 12px", fontSize: "0.65rem",
                      background: "transparent", border: "1px solid rgba(0,255,65,0.3)",
                      color: "rgba(0,255,65,0.7)", cursor: "pointer", letterSpacing: "0.1em",
                    }}
                    onMouseOver={e => { e.target.style.background = "rgba(0,255,65,0.1)"; e.target.style.color = "#00ff41"; }}
                    onMouseOut={e => { e.target.style.background = "transparent"; e.target.style.color = "rgba(0,255,65,0.7)"; }}
                  >
                    [{p.label}]
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: "0.65rem", color: "rgba(0,255,65,0.6)", display: "block", marginBottom: 6, letterSpacing: "0.2em" }}>
                TARGET DIRECTORIES: <span style={{ color: "rgba(0,255,65,0.35)" }}>(space-separated)</span>
              </label>
              <input value={dir} onChange={e => setDir(e.target.value)} style={{
                width: "100%", boxSizing: "border-box",
                background: "rgba(0,0,0,0.5)", border: "1px solid rgba(0,255,65,0.3)",
                color: "#00ff41", padding: "8px 12px", fontSize: "0.85rem",
                fontFamily: "inherit", outline: "none",
              }}
                onFocus={e => e.target.style.borderColor = "#00ff41"}
                onBlur={e => e.target.style.borderColor = "rgba(0,255,65,0.3)"}
                placeholder="/var/log /tmp /var/cache"
              />
            </div>

            <div style={{ marginBottom: 24 }}>
              <label style={{ fontSize: "0.65rem", color: "rgba(0,255,65,0.6)", display: "block", marginBottom: 6, letterSpacing: "0.2em" }}>
                CLEANUP RULES: <span style={{ color: "rgba(0,255,65,0.35)" }}>(natural language)</span>
              </label>
              <textarea value={rules} onChange={e => setRules(e.target.value)} rows={2} style={{
                width: "100%", boxSizing: "border-box",
                background: "rgba(0,0,0,0.5)", border: "1px solid rgba(0,255,65,0.3)",
                color: "#00ff41", padding: "8px 12px", fontSize: "0.85rem",
                fontFamily: "inherit", outline: "none", resize: "none",
              }}
                onFocus={e => e.target.style.borderColor = "#00ff41"}
                onBlur={e => e.target.style.borderColor = "rgba(0,255,65,0.3)"}
                placeholder="logs older than 7 days, temp files, pip cache, .DS_Store..."
              />
            </div>

            <button onClick={runScan} style={{
              width: "100%", padding: "14px", fontSize: "0.85rem",
              background: "rgba(0,255,65,0.1)", border: "1px solid #00ff41",
              color: "#00ff41", cursor: "pointer", letterSpacing: "0.3em",
              fontFamily: "inherit", fontWeight: 700,
              boxShadow: "0 0 20px rgba(0,255,65,0.2)",
            }}
              onMouseOver={e => { e.target.style.background = "rgba(0,255,65,0.2)"; e.target.style.boxShadow = "0 0 30px rgba(0,255,65,0.4)"; }}
              onMouseOut={e => { e.target.style.background = "rgba(0,255,65,0.1)"; e.target.style.boxShadow = "0 0 20px rgba(0,255,65,0.2)"; }}
            >
              ▶ INITIALIZE CLAUDE SCAN AGENT
            </button>
          </div>
        )}

        {/* Scanning state */}
        {phase === "scanning" && (
          <div style={{ border: "1px solid rgba(0,255,65,0.3)", background: "rgba(0,255,65,0.03)", padding: 24, marginBottom: 24 }}>
            <div style={{ fontSize: "0.7rem", color: "rgba(0,255,65,0.6)", letterSpacing: "0.2em", marginBottom: 16 }}>
              ─── CLAUDE AGENT ACTIVE ──────────────────────────────
            </div>
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.7rem", color: "rgba(0,255,65,0.6)", marginBottom: 6 }}>
                <span>FILESYSTEM SCAN PROGRESS</span>
                <span>{Math.round(scanProgress)}%</span>
              </div>
              <ProgressBar value={scanProgress} max={100} />
            </div>
            <div style={{ fontSize: "0.75rem", color: "rgba(0,255,65,0.5)", marginTop: 12 }}>
              Claude is calling real filesystem tools — watch the log below...
            </div>
          </div>
        )}

        {/* Results panel */}
        {(phase === "confirm" || phase === "cleaning" || phase === "done") && scanData && (
          <div style={{ marginBottom: 24 }}>
            {/* Summary cards */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 20 }}>
              {[
                { label: "FILES SCANNED",  value: scanData.scan_summary?.total_files_scanned ?? "—" },
                { label: "JUNK FOUND",     value: scanData.scan_summary?.junk_files_found ?? "—",         color: "#fbbf24" },
                { label: "TOTAL SIZE",     value: `${(scanData.scan_summary?.total_size_mb ?? 0).toFixed(0)} MB`, color: "#f87171" },
                { label: "WILL FREE",      value: `${totalSelected.toFixed(0)} MB`,                        color: "#4ade80" },
              ].map(c => (
                <div key={c.label} style={{
                  border: `1px solid rgba(${c.color ? "255,255,255" : "0,255,65"},0.12)`,
                  background: "rgba(0,0,0,0.4)", padding: "12px 16px", textAlign: "center",
                }}>
                  <div style={{ fontSize: "1.4rem", fontWeight: 900, color: c.color || "#00ff41", textShadow: `0 0 15px ${c.color || "#00ff41"}` }}>
                    {c.value}
                  </div>
                  <div style={{ fontSize: "0.55rem", color: "rgba(0,255,65,0.5)", letterSpacing: "0.15em", marginTop: 4 }}>
                    {c.label}
                  </div>
                </div>
              ))}
            </div>

            {/* File list */}
            {phase === "confirm" && (
              <div style={{ border: "1px solid rgba(0,255,65,0.2)", background: "rgba(0,0,0,0.3)", marginBottom: 16 }}>
                <div style={{
                  padding: "10px 16px", borderBottom: "1px solid rgba(0,255,65,0.1)",
                  fontSize: "0.65rem", color: "rgba(0,255,65,0.5)", letterSpacing: "0.2em",
                  display: "flex", justifyContent: "space-between",
                }}>
                  <span>─── TARGET FILES ({scanData.files?.length ?? 0}) ─────────────────</span>
                  <span style={{ color: "rgba(0,255,65,0.4)" }}>{selectedFiles.size} selected · {totalSelected.toFixed(1)} MB</span>
                </div>
                <div style={{ maxHeight: 320, overflowY: "auto" }}>
                  {(scanData.files || []).map(f => {
                    const cat = CATEGORIES[f.category] || CATEGORIES.temp;
                    const isSelected = selectedFiles.has(f.path);
                    return (
                      <div key={f.path} onClick={() => toggleFile(f.path)} style={{
                        padding: "10px 16px", cursor: "pointer",
                        borderBottom: "1px solid rgba(0,255,65,0.05)",
                        background: isSelected ? "rgba(0,255,65,0.04)" : "transparent",
                        display: "flex", alignItems: "center", gap: 12,
                        opacity: isSelected ? 1 : 0.4,
                        transition: "opacity 0.15s, background 0.15s",
                      }}>
                        <div style={{
                          width: 14, height: 14, flexShrink: 0,
                          border: `1px solid ${isSelected ? "#00ff41" : "rgba(0,255,65,0.3)"}`,
                          background: isSelected ? "#00ff41" : "transparent",
                          display: "flex", alignItems: "center", justifyContent: "center",
                        }}>
                          {isSelected && <span style={{ color: "#000", fontSize: 9, fontWeight: 900 }}>✓</span>}
                        </div>
                        <span style={{ fontSize: "0.65rem", color: RISK_COLORS[f.risk] || "#00ff41", width: 58, flexShrink: 0 }}>
                          [{(f.risk || "safe").toUpperCase()}]
                        </span>
                        <span style={{ flex: 1, fontSize: "0.75rem", color: "rgba(0,255,65,0.9)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                          title={f.reason}>
                          {f.path}
                        </span>
                        <span style={{ fontSize: "0.65rem", color: cat.color, width: 72, textAlign: "right", flexShrink: 0 }}>
                          {cat.icon} {f.category}
                        </span>
                        <span style={{ fontSize: "0.7rem", color: "#f87171", width: 62, textAlign: "right", flexShrink: 0 }}>
                          {(f.size_mb || 0).toFixed(1)} MB
                        </span>
                      </div>
                    );
                  })}
                </div>
                {scanData.files?.some(f => f.risk === "high") && (
                  <div style={{ padding: "8px 16px", borderTop: "1px solid rgba(0,255,65,0.1)", fontSize: "0.65rem", color: "#f87171" }}>
                    ⚠ High-risk files are unchecked by default. Review carefully before selecting.
                  </div>
                )}
              </div>
            )}

            {/* Confirm buttons */}
            {phase === "confirm" && (
              <div style={{ display: "flex", gap: 12 }}>
                <button onClick={() => { setPhase("idle"); setLogs([]); setScanData(null); }} style={{
                  flex: 1, padding: "12px", fontSize: "0.75rem",
                  background: "transparent", border: "1px solid rgba(0,255,65,0.3)",
                  color: "rgba(0,255,65,0.5)", cursor: "pointer", letterSpacing: "0.2em", fontFamily: "inherit",
                }}>
                  ← ABORT / RESCAN
                </button>
                <button onClick={runClean} disabled={selectedFiles.size === 0} style={{
                  flex: 3, padding: "12px", fontSize: "0.85rem",
                  background: selectedFiles.size === 0 ? "rgba(239,68,68,0.04)" : "rgba(239,68,68,0.1)",
                  border: "1px solid #ef4444", color: "#ef4444",
                  cursor: selectedFiles.size === 0 ? "not-allowed" : "pointer",
                  letterSpacing: "0.25em", fontWeight: 700, fontFamily: "inherit",
                  boxShadow: "0 0 20px rgba(239,68,68,0.2)",
                  opacity: selectedFiles.size === 0 ? 0.5 : 1,
                }}
                  onMouseOver={e => { if (selectedFiles.size > 0) e.target.style.background = "rgba(239,68,68,0.2)"; }}
                  onMouseOut={e => { e.target.style.background = "rgba(239,68,68,0.1)"; }}
                >
                  ⚠ EXECUTE CLEANUP — DELETE {selectedFiles.size} FILES ({totalSelected.toFixed(1)} MB)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Log terminal */}
        {logs.length > 0 && (
          <div style={{ border: "1px solid rgba(0,255,65,0.2)", background: "rgba(0,0,0,0.6)" }}>
            <div style={{ padding: "8px 16px", borderBottom: "1px solid rgba(0,255,65,0.1)", fontSize: "0.6rem", color: "rgba(0,255,65,0.4)", letterSpacing: "0.2em" }}>
              ─── CLAUDE AGENT LOG STREAM ───────────────────────────
            </div>
            <div ref={logRef} style={{ height: 240, overflowY: "auto", padding: 16, fontSize: "0.72rem", lineHeight: 1.7 }}>
              {logs.map((l, i) => (
                <div key={i} style={{ color: LOG_COLORS[l.type] || "#00ff41" }}>
                  <span style={{ color: "rgba(0,255,65,0.3)", marginRight: 8 }}>{l.ts}</span>
                  {l.msg}
                </div>
              ))}
              {phase === "scanning" && <div style={{ color: "rgba(0,255,65,0.6)" }}>█</div>}
            </div>
          </div>
        )}

        {/* Done */}
        {phase === "done" && (
          <div style={{ marginTop: 16, textAlign: "center" }}>
            <div style={{ fontSize: "1.1rem", color: "#4ade80", letterSpacing: "0.3em", marginBottom: 8, textShadow: "0 0 20px #4ade80" }}>
              ✓ CLEANUP COMPLETE — {cleanResult ? `${cleanResult.deleted} FILES DELETED` : "DONE"}
            </div>
            <button onClick={() => { setPhase("idle"); setLogs([]); setScanData(null); setCleanResult(null); }} style={{
              padding: "10px 32px", fontSize: "0.75rem",
              background: "transparent", border: "1px solid rgba(0,255,65,0.4)",
              color: "rgba(0,255,65,0.7)", cursor: "pointer", letterSpacing: "0.2em", fontFamily: "inherit",
            }}>
              ← NEW SCAN
            </button>
          </div>
        )}

        {/* Footer */}
        <div style={{ marginTop: 32, textAlign: "center", fontSize: "0.6rem", color: "rgba(0,255,65,0.2)", letterSpacing: "0.15em" }}>
          SERVER JANITOR ◈ CLAUDE TOOL-USE AGENT ◈ ANTHROPIC ◈ github.com/XingruiWang/server-janitor
        </div>
      </div>

      <style>{`
        * { scrollbar-width: thin; scrollbar-color: rgba(0,255,65,0.3) transparent; }
        *::-webkit-scrollbar { width: 4px; }
        *::-webkit-scrollbar-track { background: transparent; }
        *::-webkit-scrollbar-thumb { background: rgba(0,255,65,0.3); }
        @keyframes blink { 50% { opacity: 0; } }
      `}</style>
    </div>
  );
}
