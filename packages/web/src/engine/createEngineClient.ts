import { RemoteUsiEngineClient } from './remoteUsiClient';
import { getEngineMode, type IEngineClient } from './types';
import { UsiEngineClient } from './usiClient';

export function createEngineClient(): IEngineClient {
  if (getEngineMode() === 'remote') {
    return new RemoteUsiEngineClient();
  }
  return new UsiEngineClient();
}
