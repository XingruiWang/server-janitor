import Anthropic from '@anthropic-ai/sdk';
import * as fsTools from './fs-tools.js';

const SYSTEM_PROMPT = `You are SERVER JANITOR — a filesystem analysis agent with real tools.

Use your tools methodically to investigate the target directories:
1. Call get_disk_usage on each target directory to understand the scale
2. Call list_directory to see what files and subdirectories exist
3. Call find_files with patterns to locate specific junk (*.log.*.gz, *.tmp, __pycache__, .DS_Store, *.pyc, etc.)
4. Call get_file_info on suspicious individual files if you need more details

After your investigation, respond with ONLY a JSON object (no markdown, no code fences) in this exact format:
{
  "scan_summary": {
    "total_files_scanned": <number>,
    "junk_files_found": <number>,
    "total_size_mb": <number>,
    "categories": ["log", "temp", "cache", "backup", "orphan", "duplicate"]
  },
  "files": [
    {
      "path": "/exact/real/path/returned/by/your/tools",
      "size_mb": <number>,
      "last_modified": "YYYY-MM-DD",
      "category": "log|temp|cache|backup|orphan|duplicate",
      "reason": "Why this file is junk",
      "risk": "safe|low|medium|high"
    }
  ],
  "cleanup_log": [
    ">> Scanning /var/log...",
    ">> Found X rotated log files older than 30 days",
    ">> [OK] /var/log/nginx/access.log.2.gz marked for deletion"
  ],
  "freed_mb": <sum of size_mb for all junk files>,
  "recommendation": "Brief summary of findings and any warnings"
}

CRITICAL RULES:
- Only report REAL paths that your tools actually returned. Never invent file paths.
- Assess risk accurately: "safe" = clearly junk with no risk, "high" = could break running services
- Include 5-20 junk files. If you find nothing, say so in recommendation with freed_mb: 0`;

const TOOLS = [
  {
    name: 'list_directory',
    description: 'List files and subdirectories in a path with size and modification time.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path to list' },
        include_hidden: { type: 'boolean', description: 'Include hidden files (default false)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'get_disk_usage',
    description: 'Get total disk usage for a directory or file path.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to measure' },
      },
      required: ['path'],
    },
  },
  {
    name: 'find_files',
    description: 'Find files matching criteria: name pattern, minimum age in days, minimum size in KB.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Root directory to search from' },
        name_pattern: { type: 'string', description: 'Glob pattern, e.g. "*.log", "*.tmp", "*.pyc"' },
        min_age_days: { type: 'number', description: 'Only files older than N days' },
        min_size_kb: { type: 'number', description: 'Only files larger than N KB' },
        max_results: { type: 'number', description: 'Max results (default 50)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'get_file_info',
    description: 'Get detailed information (size, dates) for a specific file.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path' },
      },
      required: ['path'],
    },
  },
];

async function callTool(name, input) {
  switch (name) {
    case 'list_directory':
      return fsTools.listDirectory(input.path, input.include_hidden);
    case 'get_disk_usage':
      return fsTools.getDiskUsage(input.path);
    case 'find_files':
      return fsTools.findFiles(input);
    case 'get_file_info':
      return fsTools.getFileInfo(input.path);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function* runScanAgent({ directories, rules }) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const messages = [
    {
      role: 'user',
      content: `Scan these directories: ${directories}\n\nCleanup rules: ${rules || 'standard junk: temp files, old logs, caches, build artifacts'}\n\nUse your tools to scan the real filesystem, then return your JSON analysis.`,
    },
  ];

  const MAX_ITERATIONS = 12;

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      tools: TOOLS,
      messages,
    });

    messages.push({ role: 'assistant', content: response.content });

    if (response.stop_reason === 'end_turn') {
      const textBlock = response.content.find(b => b.type === 'text');
      if (textBlock) {
        const match = textBlock.text.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            const result = JSON.parse(match[0]);
            yield { type: 'done', result };
            return;
          } catch (e) {
            yield { type: 'error', message: `Failed to parse agent result: ${e.message}` };
            return;
          }
        }
      }
      yield { type: 'error', message: 'Agent finished without returning a valid JSON result' };
      return;
    }

    if (response.stop_reason === 'tool_use') {
      const toolResults = [];

      for (const block of response.content) {
        if (block.type !== 'tool_use') continue;

        yield { type: 'tool_call', tool: block.name, input: block.input };

        let resultData;
        try {
          resultData = await callTool(block.name, block.input);
          const count = Array.isArray(resultData) ? resultData.length : null;
          const summary = count !== null
            ? `${count} item${count !== 1 ? 's' : ''} found`
            : JSON.stringify(resultData).slice(0, 120);
          yield { type: 'tool_result', tool: block.name, summary };
        } catch (e) {
          resultData = { error: e.message };
          yield { type: 'tool_result', tool: block.name, summary: `Error: ${e.message}` };
        }

        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: JSON.stringify(resultData),
        });
      }

      messages.push({ role: 'user', content: toolResults });
    }
  }

  yield { type: 'error', message: 'Max tool iterations reached without completing scan' };
}
