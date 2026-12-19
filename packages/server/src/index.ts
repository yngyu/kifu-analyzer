import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { loadServerConfig } from './config.js';
import { UsiSessionManager } from './wsHandler.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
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
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

function parseRequestUrl(req: http.IncomingMessage): URL | null {
  try {
    return new URL(req.url ?? '/', 'http://localhost');
  } catch {
    return null;
  }
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function serveStaticFile(
  staticDir: string,
  urlPath: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const normalizedRel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const resolved = path.resolve(staticDir, normalizedRel);
  const staticRoot = path.resolve(staticDir);

  if (resolved !== staticRoot && !resolved.startsWith(`${staticRoot}${path.sep}`)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let filePath = resolved;
  let stat: fs.Stats | null = null;
  try {
    stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = fs.statSync(filePath);
    }
  } catch {
    stat = null;
  }

  // SPA fallback for client routes without a file extension
  if (!stat && !path.extname(normalizedRel)) {
    const fallback = path.join(staticRoot, 'index.html');
    try {
      stat = fs.statSync(fallback);
      filePath = fallback;
    } catch {
      stat = null;
    }
  }

  if (!stat?.isFile()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const isHashedAsset =
    filePath.startsWith(path.join(staticRoot, 'assets') + path.sep);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': isHashedAsset
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  res.on('close', () => {
    if (!res.writableEnded) {
      stream.destroy();
    }
  });
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500);
    }
    res.end();
  });
  stream.pipe(res);
}

const config = loadServerConfig();
const sessions = new UsiSessionManager(config);

const server = http.createServer((req, res) => {
  const method = req.method ?? 'GET';
  const url = parseRequestUrl(req);
  if (!url) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  if (url.pathname === '/healthz') {
    const engineExists = fs.existsSync(config.engineBin);
    sendJson(res, engineExists ? 200 : 503, {
      status: engineExists ? 'ok' : 'missing-engine',
      activeSessions: sessions.activeSessionCount,
      maxSessions: config.maxSessions,
    });
    return;
  }

  if (url.pathname === '/api/engine-info') {
    sendJson(res, 200, {
      mode: 'remote',
      evalName: config.evalName,
      threads: config.threads,
      hashMb: config.hashMb,
      fvScale: config.fvScale,
      maxMultiPv: config.maxMultiPv,
      activeSessions: sessions.activeSessionCount,
      maxSessions: config.maxSessions,
    });
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'Not Found' });
    return;
  }

  if ((method === 'GET' || method === 'HEAD') && config.staticDir) {
    serveStaticFile(config.staticDir, url.pathname, req, res);
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 256 * 1024,
});

server.on('upgrade', (req, socket, head) => {
  const url = parseRequestUrl(req);
  if (!url) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }
  if (url.pathname !== '/api/usi') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    sessions.handleConnection(ws);
  });
});

server.listen(config.port, config.host, () => {
  console.log(
    `[kifu-analyzer-server] listening on http://${config.host}:${config.port} (engine=${config.engineBin}, eval=${config.evalDir}, threads=${config.threads}, hash=${config.hashMb}MB, maxSessions=${config.maxSessions}, static=${config.staticDir ?? 'disabled'})`,
  );
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[kifu-analyzer-server] received ${signal}, shutting down...`);
  sessions.shutdownAll();
  wss.close();
  server.close(() => {
    process.exit(0);
  });
  const forceTimer = setTimeout(() => {
    process.exit(0);
  }, 3000);
  forceTimer.unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
