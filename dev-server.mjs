import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

function resolvePort() {
  const portFlagIndex = process.argv.indexOf('--port');
  if (portFlagIndex !== -1 && process.argv[portFlagIndex + 1]) {
    const parsed = Number(process.argv[portFlagIndex + 1]);
    if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
      return parsed;
    }
  }
  return 3000;
}

const PORT = resolvePort();
const DIST_DIR = path.resolve(process.cwd(), 'dist');
const INDEX_FILE = path.join(DIST_DIR, 'index.html');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const WARMUP_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="refresh" content="2" />
  <title>Rishi Jha | Loading…</title>
</head>
<body style="font-family:system-ui,sans-serif;background:#142B35;color:#F5F2EB;display:grid;place-items:center;min-height:100vh;margin:0">
  <p>Preparing application…</p>
</body>
</html>`;

const ngBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'ng');
const childEnv = { ...process.env, PORT: String(PORT) };
const ngWatch = spawn(
  ngBin,
  ['build', '--configuration=development', '--watch', '--delete-output-path=false'],
  {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

ngWatch.stdout.on('data', (chunk) => {
  process.stdout.write(chunk.toString());
});
ngWatch.stderr.on('data', (chunk) => {
  process.stderr.write(chunk.toString());
});
ngWatch.on('error', (err) => {
  console.error('[dev-server] Failed to launch ng build --watch:', err);
});
ngWatch.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[dev-server] ng build --watch exited with code ${code}`);
  }
});

function safeResolveDist(urlPath) {
  const cleaned = urlPath.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, cleaned);
  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

const server = http.createServer((req, res) => {
  try {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname;
    try {
      pathname = decodeURIComponent(parsedUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (pathname === '/') {
      pathname = '/index.html';
    }

    let filePath = safeResolveDist(pathname);
    if (!filePath) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const existsAsFile = fs.existsSync(filePath) && fs.statSync(filePath).isFile();

    if (!existsAsFile) {
      if (path.extname(pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      filePath = INDEX_FILE;
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      });
      res.end(req.method === 'HEAD' ? undefined : WARMUP_HTML);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('[dev-server] Request error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Internal Server Error');
  }
});

server.on('error', (err) => {
  if (err && (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL')) {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`[dev-server] Listening on http://0.0.0.0:${PORT}`);
    });
    return;
  }
  console.error('[dev-server] Server error:', err);
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`[dev-server] Listening on http://0.0.0.0:${PORT}`);
});

function shutdown() {
  if (!ngWatch.killed) {
    ngWatch.kill('SIGTERM');
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
