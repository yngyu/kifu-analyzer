export interface EngineModelSpec {
  name: string;
  arch: string;
  engineUrl: string;
  evalDirUrl: string;
  cacheName: string;
  fvScale: number;
  sizeLabel: string;
}

export const ENGINE_MODEL: EngineModelSpec = {
  name: 'つようら王11mini',
  arch: 'SFNN_ka2_4096_8_64_progress8',
  engineUrl: '/engine/yaneuraou.js',
  evalDirUrl: '/eval/mini',
  cacheName: 'tuyoura11mini-eval-v1',
  fvScale: 24,
  sizeLabel: '約8.5 MB',
};

export async function clearEvalCaches(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  const ok = await caches.delete(ENGINE_MODEL.cacheName);
  return ok ? 1 : 0;
}
