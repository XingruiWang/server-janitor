import { useState, useEffect, useRef, useCallback } from "react";

const SYSTEM_PROMPT = `You are SERVER JANITOR — an elite server cleanup agent. Your job is to analyze and clean up junk files on a Linux/Unix server.

When given a target directory and cleanup rules, you will:
1. Identify files matching the cleanup criteria (temp files, logs, caches, old backups, etc.)
2. Report each file found with size, last modified, and reason for deletion
3. Simulate the cleanup operation with detailed output

ALWAYS respond in this exact JSON format:
{
  "scan_summary": {
    "total_files_scanned": <number>,
    "junk_files_found": <number>,
    "total_size_mb": <number>,
    "categories": ["logs", "temp", "cache", "backups", etc.]
  },
  "files": [
    {
      "path": "/path/to/file",
      "size_mb": <number>,
      "last_modified": "YYYY-MM-DD",
      "category": "log|temp|cache|backup|orphan|duplicate",
      "reason": "Why this file is junk",
      "risk": "safe|low|medium|high"
    }
  ],
  "cleanup_log": [
    ">> Scanning /var/log...",
    ">> Found 23 rotated log files older than 30 days",
    ">> Removing /var/log/nginx/access.log.2.gz (2.3 MB)...",
    ">> [OK] Deleted successfully",
    ...
  ],
  "freed_mb": <total MB freed>,
  "recommendation": "Brief summary of what was cleaned and any warnings"
}

Generate realistic but fictional file paths. Make it feel like a real server cleanup operation. Include 8-20 files. Mix safe deletions with 1-2 medium/high risk items that need user attention.`;

const CATEGORIES = {
  log: { color: "#f59e0b", icon: "📋" },
  temp: { color: "#6366f1", icon: "🗑️" },
  cache: { color: "#8b5cf6", icon: "💾" },
  backup: { color: "#3b82f6", icon: "📦" },
  orphan: { color: "#ef4444", icon: "👻" },
  duplicate: { color: "#ec4899", icon: "📄" },
};

const RISK_COLORS = {
  safe: "#22c55e",
  low: "#84cc16",
  medium: "#f59e0b",
  high: "#ef4444",
};

const PRESETS = [
  { label: "Web Server", dir: "/var/www /var/log/nginx /tmp", rules: "logs older than 7d, temp files, compiled assets cache" },
  { label: "Dev Machine", dir: "/home/ryan /tmp ~/.cache", rules: "node_modules backups, pip cache, .DS_Store, *.pyc files" },
  { label: "Database Server", dir: "/var/lib/mysql /var/log /tmp", rules: "old binary logs, audit logs > 30d, temp tablespace" },
  { label: "CI/CD Runner", dir: "/builds /tmp /var/cache/apt", rules: "old build artifacts, docker layer cache, apt cache" },
];

function TypewriterText({ text, speed = 18, onDone }) {
  const [displayed, setDisplayed] = useState("");
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setDisplayed("");
    setIdx(0);
  }, [text]);

  useEffect(() => {
    if (idx < text.length) {
      const t = setTimeout(() => {
        setDisplayed((p) => p + text[idx]);
        setIdx((i) => i + 1);
      }, speed);
      return () => clearTimeout(t);
    } else if (onDone) {
      onDone();
    }
  }, [idx, text, speed, onDone]);

  return <span>{displayed}<span className="cursor">█</span></span>;
}

function ScanLine() {
  return (
    <div style={{
      position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
      background: "repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,255,65,0.015) 2px, rgba(0,255,65,0.015) 4px)",
      pointerEvents: "none", zIndex: 1,
    }} />
  );
}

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
    <div style={{ position: "relative", display: "inline-block" }}>
      <span style={{
        fontFamily: "'Courier New', monospace",
        fontSize: "2rem",
        fontWeight: 900,
        color: "#00ff41",
        letterSpacing: "0.25em",
        textShadow: glitch
          ? "2px 0 #ff0080, -2px 0 #00ffff"
          : "0 0 20px rgba(0,255,65,0.8), 0 0 40px rgba(0,255,65,0.4)",
        transition: "text-shadow 0.1s",
        transform: glitch ? "skewX(-2deg)" : "none",
        display: "inline-block",
      }}>
        {text}
      </span>
    </div>
  );
}

function ProgressBar({ value, max, color = "#00ff41" }) {
  const pct = max ? Math.min((value / max) * 100, 100) : 0;
  return (
    <div style={{ height: 6, background: "rgba(0,255,65,0.1)", borderRadius: 3, overflow: "hidden", border: "1px solid rgba(0,255,65,0.2)" }}>
      <div style={{
        height: "100%", width: `${pct}%`, background: color,
        boxShadow: `0 0 8px ${color}`,
        transition: "width 0.3s ease",
      }} />
    </div>
  );
}

export default function ServerJanitor() {
  const [dir, setDir] = useState("/var/log /tmp /var/cache");
  const [rules, setRules] = useState("logs older than 7 days, temp files, pip cache, .DS_Store");
  const [phase, setPhase] = useState("idle"); // idle | scanning | confirm | cleaning | done | error
  const [scanData, setScanData] = useState(null);
  const [logs, setLogs] = useState([]);
  const [selectedFiles, setSelectedFiles] = useState(new Set());
  const [logIdx, setLogIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const logRef = useRef(null);
  const [scanProgress, setScanProgress] = useState(0);

  const addLog = useCallback((msg, type = "info") => {
    setLogs((l) => [...l, { msg, type, ts: new Date().toLocaleTimeString("en-US", { hour12: false }) }]);
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  // Animate scan progress
  useEffect(() => {
    if (phase === "scanning") {
      setScanProgress(0);
      const t = setInterval(() => {
        setScanProgress((p) => {
          if (p >= 90) { clearInterval(t); return 90; }
          return p + Math.random() * 8;
        });
      }, 200);
      return () => clearInterval(t);
    }
    if (phase === "confirm") setScanProgress(100);
  }, [phase]);

  const runScan = async () => {
    if (!dir.trim()) return;
    setPhase("scanning");
    setLogs([]);
    setScanData(null);
    setSelectedFiles(new Set());
    setLoading(true);

    addLog(`[INIT] Server Janitor v2.4.1 — AGENT MODE`, "system");
    addLog(`[SCAN] Target directories: ${dir}`, "info");
    addLog(`[RULE] Cleanup rules: ${rules}`, "info");
    addLog(`[CONN] Connecting to Claude Code Agent...`, "info");

    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 2000,
          system: SYSTEM_PROMPT,
          messages: [{
            role: "user",
            content: `Scan these directories: ${dir}\nCleanup rules: ${rules}\nGenerate a realistic server cleanup analysis.`
          }]
        })
      });

      const data = await res.json();
      const raw = data.content?.find(b => b.type === "text")?.text || "";
      const clean = raw.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(clean);

      setScanData(parsed);
      setSelectedFiles(new Set(parsed.files.filter(f => f.risk !== "high").map(f => f.path)));
      setPhase("confirm");
      addLog(`[DONE] Scan complete — ${parsed.scan_summary.junk_files_found} junk files (${parsed.scan_summary.total_size_mb.toFixed(1)} MB)`, "success");
    } catch (e) {
      addLog(`[ERR] Agent error: ${e.message}`, "error");
      setPhase("error");
    } finally {
      setLoading(false);
    }
  };

  const runClean = async () => {
    setPhase("cleaning");
    setLogIdx(0);
    addLog(`[EXEC] Starting cleanup — ${selectedFiles.size} files selected`, "system");

    const cleanLogs = scanData?.cleanup_log || [];
    for (let i = 0; i < cleanLogs.length; i++) {
      await new Promise(r => setTimeout(r, 80 + Math.random() * 120));
      const line = cleanLogs[i];
      const type = line.includes("[OK]") ? "success" : line.includes(">>") ? "info" : "warn";
      addLog(line, type);
      setLogIdx(i);
    }

    addLog(``, "info");
    addLog(`[COMPLETE] ✓ Freed ${scanData.freed_mb.toFixed(1)} MB`, "success");
    addLog(`[NOTE] ${scanData.recommendation}`, "warn");
    setPhase("done");
  };

  const toggleFile = (path) => {
    setSelectedFiles(prev => {
      const n = new Set(prev);
      n.has(path) ? n.delete(path) : n.add(path);
      return n;
    });
  };

  const applyPreset = (preset) => {
    setDir(preset.dir);
    setRules(preset.rules);
  };

  const totalSelected = scanData?.files.filter(f => selectedFiles.has(f.path)).reduce((a, f) => a + f.size_mb, 0) || 0;

  const LOG_COLORS = { system: "#00ff41", info: "#7dd3fc", success: "#4ade80", error: "#f87171", warn: "#fbbf24" };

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

      {/* Grid bg */}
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
            ◈ ANTHROPIC CLAUDE CODE AGENT ◈
          </div>
          <GlitchTitle text="SERVER JANITOR" />
          <div style={{ fontSize: "0.75rem", color: "rgba(0,255,65,0.6)", marginTop: 6, letterSpacing: "0.15em" }}>
            AUTOMATED JUNK FILE ELIMINATION SYSTEM — v2.4.1
          </div>
          <div style={{
            display: "inline-block", marginTop: 12, padding: "3px 12px",
            border: "1px solid rgba(0,255,65,0.3)", borderRadius: 2,
            fontSize: "0.65rem", color: "rgba(0,255,65,0.5)", letterSpacing: "0.2em",
          }}>
            {phase === "idle" && "● STANDBY"}
            {phase === "scanning" && "◉ SCANNING..."}
            {phase === "confirm" && "◈ AWAITING CONFIRMATION"}
            {phase === "cleaning" && "▶ EXECUTING CLEANUP"}
            {phase === "done" && "✓ OPERATION COMPLETE"}
            {phase === "error" && "✗ AGENT ERROR"}
          </div>
        </div>

        {/* Input Panel */}
        {(phase === "idle" || phase === "error") && (
          <div style={{
            border: "1px solid rgba(0,255,65,0.3)",
            background: "rgba(0,255,65,0.03)",
            padding: 24, marginBottom: 24,
          }}>
            <div style={{ fontSize: "0.7rem", color: "rgba(0,255,65,0.6)", letterSpacing: "0.2em", marginBottom: 16 }}>
              ─── MISSION PARAMETERS ───────────────────────────────
            </div>

            {/* Presets */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: "0.65rem", color: "rgba(0,255,65,0.5)", marginBottom: 8, letterSpacing: "0.15em" }}>
                QUICK PRESETS:
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {PRESETS.map(p => (
                  <button key={p.label} onClick={() => applyPreset(p)} style={{
                    padding: "5px 12px", fontSize: "0.65rem",
                    background: "transparent", border: "1px solid rgba(0,255,65,0.3)",
                    color: "rgba(0,255,65,0.7)", cursor: "pointer", letterSpacing: "0.1em",
                    transition: "all 0.15s",
                  }}
                    onMouseOver={e => { e.target.style.background = "rgba(0,255,65,0.1)"; e.target.style.color = "#00ff41"; }}
                    onMouseOut={e => { e.target.style.background = "transparent"; e.target.style.color = "rgba(0,255,65,0.7)"; }}>
                    [{p.label}]
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: "0.65rem", color: "rgba(0,255,65,0.6)", display: "block", marginBottom: 6, letterSpacing: "0.2em" }}>
                TARGET DIRECTORIES:
              </label>
              <input value={dir} onChange={e => setDir(e.target.value)} style={{
                width: "100%", boxSizing: "border-box",
                background: "rgba(0,0,0,0.5)", border: "1px solid rgba(0,255,65,0.3)",
                color: "#00ff41", padding: "8px 12px", fontSize: "0.85rem",
                fontFamily: "inherit", outline: "none",
              }}
                onFocus={e => e.target.style.borderColor = "#00ff41"}
                onBlur={e => e.target.style.borderColor = "rgba(0,255,65,0.3)"}
                placeholder="/var/log /tmp /var/cache" />
            </div>

            <div style={{ marginBottom: 24 }}>
              <label style={{ fontSize: "0.65rem", color: "rgba(0,255,65,0.6)", display: "block", marginBottom: 6, letterSpacing: "0.2em" }}>
                CLEANUP RULES:
              </label>
              <textarea value={rules} onChange={e => setRules(e.target.value)} rows={2} style={{
                width: "100%", boxSizing: "border-box",
                background: "rgba(0,0,0,0.5)", border: "1px solid rgba(0,255,65,0.3)",
                color: "#00ff41", padding: "8px 12px", fontSize: "0.85rem",
                fontFamily: "inherit", outline: "none", resize: "none",
              }}
                onFocus={e => e.target.style.borderColor = "#00ff41"}
                onBlur={e => e.target.style.borderColor = "rgba(0,255,65,0.3)"}
                placeholder="logs older than 7 days, temp files, orphan packages..." />
            </div>

            <button onClick={runScan} disabled={loading} style={{
              width: "100%", padding: "14px", fontSize: "0.85rem",
              background: "rgba(0,255,65,0.1)", border: "1px solid #00ff41",
              color: "#00ff41", cursor: "pointer", letterSpacing: "0.3em",
              fontFamily: "inherit", fontWeight: 700,
              boxShadow: "0 0 20px rgba(0,255,65,0.2)",
              transition: "all 0.2s",
            }}
              onMouseOver={e => { e.target.style.background = "rgba(0,255,65,0.2)"; e.target.style.boxShadow = "0 0 30px rgba(0,255,65,0.4)"; }}
              onMouseOut={e => { e.target.style.background = "rgba(0,255,65,0.1)"; e.target.style.boxShadow = "0 0 20px rgba(0,255,65,0.2)"; }}>
              ▶ INITIALIZE SCAN AGENT
            </button>
          </div>
        )}

        {/* Scan Progress */}
        {phase === "scanning" && (
          <div style={{ border: "1px solid rgba(0,255,65,0.3)", background: "rgba(0,255,65,0.03)", padding: 24, marginBottom: 24 }}>
            <div style={{ fontSize: "0.7rem", color: "rgba(0,255,65,0.6)", letterSpacing: "0.2em", marginBottom: 16 }}>
              ─── CLAUDE AGENT SCANNING ────────────────────────────
            </div>
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.7rem", color: "rgba(0,255,65,0.6)", marginBottom: 6 }}>
                <span>FILESYSTEM SCAN PROGRESS</span>
                <span>{Math.round(scanProgress)}%</span>
              </div>
              <ProgressBar value={scanProgress} max={100} />
            </div>
            <div style={{ fontSize: "0.75rem", color: "rgba(0,255,65,0.5)", animation: "pulse 1s infinite" }}>
              <TypewriterText text="Analyzing filesystem... invoking Claude Code agent..." speed={40} />
            </div>
          </div>
        )}

        {/* Confirm Panel */}
        {(phase === "confirm" || phase === "cleaning" || phase === "done") && scanData && (
          <div style={{ marginBottom: 24 }}>
            {/* Summary Cards */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 20 }}>
              {[
                { label: "FILES SCANNED", value: scanData.scan_summary.total_files_scanned },
                { label: "JUNK FOUND", value: scanData.scan_summary.junk_files_found, color: "#fbbf24" },
                { label: "TOTAL SIZE", value: `${scanData.scan_summary.total_size_mb.toFixed(0)} MB`, color: "#f87171" },
                { label: "WILL FREE", value: `${totalSelected.toFixed(0)} MB`, color: "#4ade80" },
              ].map(c => (
                <div key={c.label} style={{
                  border: `1px solid rgba(${c.color ? "255,255,255" : "0,255,65"},0.15)`,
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

            {/* File List */}
            {phase === "confirm" && (
              <div style={{ border: "1px solid rgba(0,255,65,0.2)", background: "rgba(0,0,0,0.3)", marginBottom: 16 }}>
                <div style={{ padding: "10px 16px", borderBottom: "1px solid rgba(0,255,65,0.1)", fontSize: "0.65rem", color: "rgba(0,255,65,0.5)", letterSpacing: "0.2em", display: "flex", justifyContent: "space-between" }}>
                  <span>─── TARGET FILES ({scanData.files.length}) ─────────────────</span>
                  <span style={{ color: "rgba(0,255,65,0.4)" }}>{selectedFiles.size} selected</span>
                </div>
                <div style={{ maxHeight: 300, overflowY: "auto" }}>
                  {scanData.files.map((f, i) => {
                    const cat = CATEGORIES[f.category] || CATEGORIES.temp;
                    const isSelected = selectedFiles.has(f.path);
                    return (
                      <div key={f.path} onClick={() => toggleFile(f.path)} style={{
                        padding: "10px 16px", cursor: "pointer",
                        borderBottom: "1px solid rgba(0,255,65,0.05)",
                        background: isSelected ? "rgba(0,255,65,0.04)" : "transparent",
                        display: "flex", alignItems: "center", gap: 12,
                        transition: "background 0.15s",
                        opacity: isSelected ? 1 : 0.4,
                      }}>
                        <div style={{
                          width: 14, height: 14, border: `1px solid ${isSelected ? "#00ff41" : "rgba(0,255,65,0.3)"}`,
                          background: isSelected ? "#00ff41" : "transparent", flexShrink: 0,
                          display: "flex", alignItems: "center", justifyContent: "center",
                        }}>
                          {isSelected && <span style={{ color: "#000", fontSize: 9, fontWeight: 900 }}>✓</span>}
                        </div>
                        <span style={{ fontSize: "0.65rem", color: RISK_COLORS[f.risk], width: 50, flexShrink: 0 }}>
                          [{f.risk.toUpperCase()}]
                        </span>
                        <span style={{ flex: 1, fontSize: "0.75rem", color: "rgba(0,255,65,0.9)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {f.path}
                        </span>
                        <span style={{ fontSize: "0.65rem", color: cat.color, width: 60, textAlign: "right", flexShrink: 0 }}>
                          {cat.icon} {f.category}
                        </span>
                        <span style={{ fontSize: "0.7rem", color: "#f87171", width: 60, textAlign: "right", flexShrink: 0 }}>
                          {f.size_mb.toFixed(1)} MB
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Execute Button */}
            {phase === "confirm" && (
              <div style={{ display: "flex", gap: 12 }}>
                <button onClick={() => { setPhase("idle"); setLogs([]); }} style={{
                  flex: 1, padding: "12px", fontSize: "0.75rem",
                  background: "transparent", border: "1px solid rgba(0,255,65,0.3)",
                  color: "rgba(0,255,65,0.5)", cursor: "pointer", letterSpacing: "0.2em", fontFamily: "inherit",
                }}>
                  ← ABORT / RESCAN
                </button>
                <button onClick={runClean} style={{
                  flex: 3, padding: "12px", fontSize: "0.85rem",
                  background: "rgba(239,68,68,0.1)", border: "1px solid #ef4444",
                  color: "#ef4444", cursor: "pointer", letterSpacing: "0.25em", fontWeight: 700, fontFamily: "inherit",
                  boxShadow: "0 0 20px rgba(239,68,68,0.2)",
                  transition: "all 0.2s",
                }}
                  onMouseOver={e => { e.target.style.background = "rgba(239,68,68,0.2)"; }}
                  onMouseOut={e => { e.target.style.background = "rgba(239,68,68,0.1)"; }}>
                  ⚠ EXECUTE CLEANUP — DELETE {selectedFiles.size} FILES ({totalSelected.toFixed(1)} MB)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Log Terminal */}
        {logs.length > 0 && (
          <div style={{ border: "1px solid rgba(0,255,65,0.2)", background: "rgba(0,0,0,0.6)" }}>
            <div style={{ padding: "8px 16px", borderBottom: "1px solid rgba(0,255,65,0.1)", fontSize: "0.6rem", color: "rgba(0,255,65,0.4)", letterSpacing: "0.2em" }}>
              ─── AGENT LOG STREAM ──────────────────────────────────
            </div>
            <div ref={logRef} style={{ height: 220, overflowY: "auto", padding: 16, fontSize: "0.72rem", lineHeight: 1.7 }}>
              {logs.map((l, i) => (
                <div key={i} style={{ color: LOG_COLORS[l.type] || "#00ff41" }}>
                  <span style={{ color: "rgba(0,255,65,0.3)", marginRight: 8 }}>{l.ts}</span>
                  {l.msg}
                </div>
              ))}
              {(phase === "cleaning") && <div style={{ color: "#00ff41" }}>█</div>}
            </div>
          </div>
        )}

        {/* Done state */}
        {phase === "done" && (
          <div style={{ marginTop: 16, textAlign: "center" }}>
            <div style={{ fontSize: "1.1rem", color: "#4ade80", letterSpacing: "0.3em", marginBottom: 8, textShadow: "0 0 20px #4ade80" }}>
              ✓ CLEANUP COMPLETE — {scanData?.freed_mb.toFixed(1)} MB RECLAIMED
            </div>
            <button onClick={() => { setPhase("idle"); setLogs([]); setScanData(null); }} style={{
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
          SERVER JANITOR ◈ POWERED BY CLAUDE CODE AGENT ◈ ANTHROPIC
        </div>
      </div>

      <style>{`
        * { scrollbar-width: thin; scrollbar-color: rgba(0,255,65,0.3) transparent; }
        *::-webkit-scrollbar { width: 4px; }
        *::-webkit-scrollbar-track { background: transparent; }
        *::-webkit-scrollbar-thumb { background: rgba(0,255,65,0.3); }
        .cursor { animation: blink 1s step-end infinite; }
        @keyframes blink { 50% { opacity: 0; } }
        @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
      `}</style>
    </div>
  );
}
