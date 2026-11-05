import type { PrivateChannel } from '../../../packages/shared/src/index.js';
export type Entry = PrivateChannel & {
  tvgId?: string;
  order: number;
  sortName: string;
  yearSort: number;
  generation: string;
};
export type Playlist = {
  id: string;
  name: string;
  url?: string;
  generation: string;
  total: number;
  invalid: number;
  updated: string;
  epg?: string;
};
export type Preferences = { active: string; hideAdult: boolean; guideUrl: string };
export const defaultPreferences: Preferences = { active: '', hideAdult: false, guideUrl: '' };
declare global {
  interface Window {
    chrome?: {
      runtime: {
        getURL: (path: string) => string;
        sendMessage: (message: unknown) => Promise<{ ok?: boolean; error?: string }>;
      };
      permissions: {
        request: (value: { origins: string[] }) => Promise<boolean>;
        contains: (value: { origins: string[] }) => Promise<boolean>;
      };
    };
  }
}
