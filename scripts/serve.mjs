// Tiny static server for previewing the site locally: node scripts/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = join(process.cwd(), 'site');
const port = Number(process.argv[2]) || 8080;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  try {
    const full = join(root, path === '/' ? 'index.html' : path);
    const [file, info] = await Promise.all([readFile(full), stat(full)]);
    res.writeHead(200, { 'content-type': types[extname(path)] || 'text/html', 'cache-control': 'no-store', 'last-modified': info.mtime.toUTCString() });
    res.end(file);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
