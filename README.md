# Server Janitor

```
  ┌──────────────────────────────────────────────────────────────┐
  │                                                              │
  │    ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗         │
  │    ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗        │
  │    ███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝        │
  │    ╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗        │
  │    ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║        │
  │    ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝        │
  │                                                              │
  │         ██╗ █████╗ ███╗   ██╗██╗████████╗ ██████╗ ██████╗   │
  │         ██║██╔══██╗████╗  ██║██║╚══██╔══╝██╔═══██╗██╔══██╗  │
  │         ██║███████║██╔██╗ ██║██║   ██║   ██║   ██║██████╔╝  │
  │    ██   ██║██╔══██║██║╚██╗██║██║   ██║   ██║   ██║██╔══██╗  │
  │    ╚█████╔╝██║  ██║██║ ╚████║██║   ██║   ╚██████╔╝██║  ██║  │
  │     ╚════╝ ╚═╝  ╚═╝╚═╝  ╚═══╝╚═╝   ╚═╝    ╚═════╝ ╚═╝  ╚═╝  │
  │                                                              │
  │         ◈  CLAUDE TOOL-USE AGENT  ◈  REAL FS SCAN  ◈        │
  └──────────────────────────────────────────────────────────────┘

  >> Claude → list_directory(/var/log)
     ↳ list_directory: 47 items found
  >> Claude → find_files({path: "/var/log", name_pattern: "*.gz", min_age_days: 30})
     ↳ find_files: 23 items found
  >> Claude → get_disk_usage(/tmp)
     ↳ get_disk_usage: {"total_size":"1.2G"}
  [DONE] Scan complete — 31 junk files (1.8 GB)
```

**Server Janitor** is a real Claude tool-use agent for scanning and cleaning junk files from Linux/Unix servers. Claude actually calls filesystem tools (`list_directory`, `find_files`, `get_disk_usage`) and decides what's junk — no simulations, no hallucinated paths.

---

## Features

- **Real Claude agent** — uses Anthropic tool_use API with actual filesystem tools
- **Live streaming** — watch Claude's tool calls stream to the terminal UI in real-time
- **Safe by design** — `ALLOWED_PATHS` whitelist prevents scanning outside configured dirs; high-risk files unchecked by default
- **You control the delete** — Claude analyzes, you confirm, backend deletes
- **Natural language rules** — just describe what to clean ("logs older than 7 days, pip cache, .DS_Store")
- **Distributable** — Docker image or `npx server-janitor`

---

## Quick Start

### Docker (recommended for servers)

```bash
docker run \
  -e ANTHROPIC_API_KEY=sk-ant-xxx \
  -e ALLOWED_PATHS=/var/log,/tmp,/var/cache \
  -v /var/log:/var/log \
  -v /tmp:/tmp \
  -p 3000:3000 \
  ghcr.io/xingruiwang/server-janitor
```

Open `http://localhost:3000` in your browser.

### npx (local machine)

```bash
ANTHROPIC_API_KEY=sk-ant-xxx npx server-janitor
```

Or with options:

```bash
ANTHROPIC_API_KEY=sk-ant-xxx npx server-janitor \
  --port=8080 \
  --allowed-paths=/tmp,/var/log
```

### From source

```bash
git clone https://github.com/XingruiWang/server-janitor
cd server-janitor
cp .env.example .env
# Edit .env and set ANTHROPIC_API_KEY
npm install
npm run build
npm start
```

For development (hot reload):

```bash
npm run dev   # Vite on :5173, Express on :3001
```

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `ANTHROPIC_API_KEY` | — | **Required.** Your Anthropic API key |
| `ALLOWED_PATHS` | `/tmp,/var/log,/var/cache` | Comma-separated dirs the agent may scan and delete from |
| `PORT` | `3000` | Port for the web UI |

---

## How It Works

```
  Browser UI
      │
      │  POST /api/scan  {directories, rules}
      ▼
  Express Server ─────────────────────────────────────────────────────┐
      │                                                               │
      │  Claude tool_use agentic loop                                │
      │  ┌─────────────────────────────────────────────────────┐    │
      │  │ Claude thinks: "I'll check disk usage first..."     │    │
      │  │   → calls list_directory(/var/log)                  │    │
      │  │   → calls find_files(*.gz, min_age=30d)             │    │
      │  │   → calls get_disk_usage(/tmp)                      │    │
      │  │   → returns JSON analysis                           │    │
      │  └─────────────────────────────────────────────────────┘    │
      │                                                               │
      │  SSE stream: tool_call events → browser log terminal         │
      │                                                               │
      │  POST /api/clean  {paths: [...confirmed files...]}           │
      │  → backend fs.unlink() each path                             │
      └───────────────────────────────────────────────────────────────┘
```

Claude uses **4 real filesystem tools**:

| Tool | Description |
|------|-------------|
| `list_directory` | List files with size + modification time |
| `get_disk_usage` | Get total size of a directory |
| `find_files` | Find by name pattern, age, or size |
| `get_file_info` | Stat a specific file |

Claude decides what's junk. You confirm. The backend deletes.

---

## Security

- The agent only operates within `ALLOWED_PATHS` — any path outside is rejected at the server level
- Delete requires explicit user confirmation in the UI — Claude never auto-deletes
- High-risk files (active logs, system files) are unchecked by default
- Docker image runs as a non-root user (`janitor`)
- API key lives only on the server, never exposed to the browser

---

## License

MIT
