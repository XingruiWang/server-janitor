import { promises as fs } from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';

const execFileAsync = promisify(execFile);

function getAllowedPaths() {
  return (process.env.ALLOWED_PATHS || '/tmp,/var/log,/var/cache')
    .split(',')
    .map(p => p.trim())
    .filter(Boolean);
}

export function isAllowed(filePath) {
  const resolved = path.resolve(filePath);
  return getAllowedPaths().some(allowed => {
    const resolvedAllowed = path.resolve(allowed);
    return resolved === resolvedAllowed || resolved.startsWith(resolvedAllowed + path.sep);
  });
}

export async function listDirectory(dirPath, includeHidden = false) {
  if (!isAllowed(dirPath)) throw new Error(`Path not in ALLOWED_PATHS: ${dirPath}`);

  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (e) {
    throw new Error(`Cannot read directory: ${e.message}`);
  }

  const results = [];
  for (const entry of entries) {
    if (!includeHidden && entry.name.startsWith('.')) continue;
    const fullPath = path.join(dirPath, entry.name);
    try {
      const stat = await fs.stat(fullPath);
      const ageMs = Date.now() - stat.mtime.getTime();
      results.push({
        name: entry.name,
        path: fullPath,
        type: entry.isDirectory() ? 'dir' : 'file',
        size_bytes: stat.size,
        size_mb: parseFloat((stat.size / 1024 / 1024).toFixed(3)),
        last_modified: stat.mtime.toISOString().split('T')[0],
        last_modified_days_ago: Math.floor(ageMs / 86400000),
      });
    } catch {
      // skip inaccessible entries
    }
  }

  return results;
}

export async function getDiskUsage(dirPath) {
  if (!isAllowed(dirPath)) throw new Error(`Path not in ALLOWED_PATHS: ${dirPath}`);
  try {
    const { stdout } = await execFileAsync('du', ['-sh', dirPath], { timeout: 15000 });
    const [size] = stdout.trim().split('\t');
    return { path: dirPath, total_size: size };
  } catch (e) {
    return { path: dirPath, error: e.message };
  }
}

export async function findFiles({ path: searchPath, name_pattern, min_age_days, min_size_kb, max_results = 50 }) {
  if (!isAllowed(searchPath)) throw new Error(`Path not in ALLOWED_PATHS: ${searchPath}`);

  const args = [searchPath, '-maxdepth', '5', '-type', 'f'];
  if (name_pattern) args.push('-name', name_pattern);
  if (min_age_days) args.push('-mtime', `+${Math.floor(min_age_days)}`);
  if (min_size_kb) args.push('-size', `+${Math.floor(min_size_kb)}k`);

  let files = [];
  try {
    const { stdout } = await execFileAsync('find', args, { timeout: 15000 });
    files = stdout.trim().split('\n').filter(Boolean).slice(0, max_results);
  } catch (e) {
    if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      // too many results, return what we have
      files = (e.stdout || '').trim().split('\n').filter(Boolean).slice(0, max_results);
    } else if (e.killed) {
      return { error: 'find timed out' };
    } else {
      return [];
    }
  }

  const results = await Promise.allSettled(
    files.map(async filePath => {
      const stat = await fs.stat(filePath);
      const ageMs = Date.now() - stat.mtime.getTime();
      return {
        path: filePath,
        size_bytes: stat.size,
        size_mb: parseFloat((stat.size / 1024 / 1024).toFixed(3)),
        last_modified: stat.mtime.toISOString().split('T')[0],
        last_modified_days_ago: Math.floor(ageMs / 86400000),
      };
    })
  );

  return results
    .filter(r => r.status === 'fulfilled')
    .map(r => r.value);
}

export async function getFileInfo(filePath) {
  if (!isAllowed(filePath)) throw new Error(`Path not in ALLOWED_PATHS: ${filePath}`);
  const stat = await fs.stat(filePath);
  const ageMs = Date.now() - stat.mtime.getTime();
  return {
    path: filePath,
    size_bytes: stat.size,
    size_mb: parseFloat((stat.size / 1024 / 1024).toFixed(3)),
    last_modified: stat.mtime.toISOString().split('T')[0],
    last_modified_days_ago: Math.floor(ageMs / 86400000),
    created: stat.birthtime.toISOString().split('T')[0],
    is_file: stat.isFile(),
    is_directory: stat.isDirectory(),
  };
}
