import { createHash } from 'node:crypto';
import type { SourceMode } from '../../shared/src/index.js';
import { entryMetadataWithHash } from './metadata-core.js';
export { sortKey, safeLogo, episodeMetadata, classify } from './metadata-core.js';
export function entryMetadata(name: string, group: string, url: string, kind: SourceMode) {
  return entryMetadataWithHash(name, group, url, kind, (value) =>
    createHash('sha256').update(value).digest('hex').slice(0, 24),
  );
}
