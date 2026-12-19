/* global importScripts, YaneuraOu */
// Classic Web Worker hosting Emscripten YaneuraOu WASM + pthreads.

let engine = null;

async function fetchWithProgress(url, cacheName, onProgress) {
  let cache = null;
  if (typeof caches !== 'undefined' && cacheName) {
    try {
      cache = await caches.open(cacheName);
      const cachedResponse = await cache.match(url);
      if (cachedResponse) {
        const buffer = await cachedResponse.arrayBuffer();
        onProgress({
          url,
          loaded: buffer.byteLength,
          total: buffer.byteLength,
          cached: true,
        });
        return new Uint8Array(buffer);
      }
    } catch {
      cache = null;
    }
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }

  const total = Number(response.headers.get('content-length') || 0);
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (cache) {
      try {
        await cache.put(
          url,
          new Response(buffer.slice(0), {
            headers: { 'Content-Type': 'application/octet-stream' },
          }),
        );
      } catch {
        // Ignore cache quota errors
      }
    }
    onProgress({
      url,
      loaded: buffer.byteLength,
      total: buffer.byteLength,
      cached: false,
    });
    return new Uint8Array(buffer);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress({
      url,
      loaded,
      total,
      cached: false,
    });
  }

  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  if (cache) {
    try {
      await cache.put(
        url,
        new Response(bytes.buffer.slice(0), {
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
      );
    } catch {
      // Ignore cache quota errors
    }
  }

  return bytes;
}

function ensureDir(FS, dirPath) {
  const parts = dirPath.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current += `/${part}`;
    try {
      FS.mkdir(current);
    } catch {
      // Directory already exists
    }
  }
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  try {
    if (msg.type === 'init') {
      if (engine) {
        try {
          engine.terminate();
        } catch {
          // ignore
        }
        engine = null;
      }

      const engineUrl = new URL(
        msg.engineUrl || '/engine/yaneuraou.js',
        self.location.href,
      ).href;
      const baseDir = engineUrl.slice(0, engineUrl.lastIndexOf('/') + 1);
      const evalFiles = Array.isArray(msg.evalFiles) ? msg.evalFiles : [];
      const cacheName = msg.cacheName || 'tuyoura11mini-eval-v1';

      const loadedEvalFiles = [];
      for (const item of evalFiles) {
        const bytes = await fetchWithProgress(item.url, cacheName, (progress) => {
          self.postMessage({
            type: 'progress',
            file: item.fsPath,
            ...progress,
          });
        });
        loadedEvalFiles.push({ fsPath: item.fsPath, bytes });
      }

      self.postMessage({ type: 'status', phase: 'loading-wasm' });
      importScripts(engineUrl);

      if (typeof YaneuraOu !== 'function') {
        throw new Error('YaneuraOu factory function not found after loading script');
      }

      engine = await YaneuraOu({
        mainScriptUrlOrBlob: engineUrl,
        locateFile: (path) => `${baseDir}${path}`,
      });

      const FS = engine.FS;
      for (const { fsPath, bytes } of loadedEvalFiles) {
        const dir = fsPath.slice(0, fsPath.lastIndexOf('/'));
        if (dir) ensureDir(FS, dir);
        FS.writeFile(fsPath, bytes);
      }

      engine.addMessageListener((line) => {
        self.postMessage({ type: 'usi', line });
      });

      self.postMessage({ type: 'ready' });
    } else if (msg.type === 'send') {
      if (!engine) {
        throw new Error('Engine is not initialized');
      }
      engine.postMessage(msg.command);
    } else if (msg.type === 'terminate') {
      if (engine) {
        engine.terminate();
        engine = null;
      }
      self.close();
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
