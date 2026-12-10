import {
  expect,
  type APIRequestContext,
  type Browser,
  type CDPSession,
  type Page,
} from '@playwright/test';

/**
 * Helpers to measure the real viewer page (hls.js on the viewer port) while a test broadcast
 * plays: how often the picture stops and for how long, how fast it starts, how many frames the
 * device drops and how much it downloads. Used by the performance specs.
 */
export type Headers = Record<string, string>;

export async function admin(request: APIRequestContext): Promise<Headers> {
  const bootstrap = await (await request.get('/api/bootstrap')).json();
  return { 'X-Localcast-Token': bootstrap.token };
}

export interface BroadcastOptions {
  /** Margin profile: auto, short, balanced or long. */
  mode: string;
  /** Highest quality the broadcast prepares; the test source is 720p. */
  maxHeight?: number;
}
export async function broadcast(
  request: APIRequestContext,
  headers: Headers,
  { mode, maxHeight = 720 }: BroadcastOptions,
) {
  await request.post('/api/stop', { headers, data: {} }).catch(() => {});
  const saved = await request.post('/api/settings', {
    headers,
    data: { bufferMode: mode, maxHeight },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await request.post('/api/demo', { headers, data: {} });
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).stream.phase, {
      timeout: 60000,
    })
    .toBe('live');
  return (await (await request.get('/api/status')).json()) as {
    viewerUrl: string;
    stream: { buffer: { levels: unknown[] }; variants: { height: number }[] };
  };
}

/** What a device is allowed: nothing limited (maximum) or a weak Wi-Fi and a slow processor. */
export interface Conditions {
  /** Bytes a second; -1 for no limit. */
  bandwidth: number;
  /** Added delay in ms. */
  latency: number;
  /** 1 is the real processor; 4 runs four times slower, like a basic television. */
  cpu: number;
}
export const MAXIMUM: Conditions = { bandwidth: -1, latency: 0, cpu: 1 };
export const MINIMUM: Conditions = { bandwidth: 312_500, latency: 150, cpu: 4 };

/**
 * One debugging session per page: network emulation set from two sessions overrides each other,
 * so a cut made from a second session would be ignored while the first one limits the device.
 */
const sessions = new WeakMap<Page, Promise<CDPSession>>();
function emulation(page: Page) {
  let session = sessions.get(page);
  if (!session) {
    session = page.context().newCDPSession(page);
    sessions.set(page, session);
  }
  return session;
}

export async function limit(page: Page, conditions: Conditions) {
  const session = await emulation(page);
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: conditions.latency,
    downloadThroughput: conditions.bandwidth,
    uploadThroughput: -1,
  });
  await session.send('Emulation.setCPUThrottlingRate', { rate: conditions.cpu });
}

export async function watch(
  browser: Browser,
  url: string,
  conditions?: Conditions,
  /** Runs before the page opens, to listen from its first moment. */
  prepare?: (page: Page) => Promise<unknown>,
) {
  // One context per device: each has its own storage, as separate devices have.
  const context = await browser.newContext();
  const page = await context.newPage();
  if (conditions) await limit(page, conditions);
  await prepare?.(page);
  const started = Date.now();
  await page.goto(url);
  const play = page.getByRole('button', { name: 'Reproducir emisión' });
  if (await play.isVisible().catch(() => false))
    await play.click({ timeout: 1500 }).catch(() => {});
  await expect
    .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), {
      timeout: 90000,
    })
    .toBeGreaterThan(1);
  const startup = (Date.now() - started) / 1000;
  await page.evaluate(() => {
    const video = document.querySelector('video')!;
    const meter = { waiting: 0, stalledMs: 0, since: 0, log: [] as number[] };
    (window as unknown as { __meter: typeof meter }).__meter = meter;
    video.addEventListener('waiting', () => {
      if (!meter.since && !video.seeking) {
        meter.waiting++;
        meter.since = performance.now();
      }
    });
    video.addEventListener('playing', () => {
      if (meter.since) {
        meter.stalledMs += performance.now() - meter.since;
        meter.log.push(Math.round(performance.now() - meter.since));
      }
      meter.since = 0;
    });
  });
  return { context, page, startup };
}

export async function meter(page: Page) {
  return page.evaluate(() => {
    const m = (
      window as unknown as {
        __meter: { waiting: number; stalledMs: number; since: number; log: number[] };
      }
    ).__meter;
    const video = document.querySelector('video')!;
    const open = m.since ? performance.now() - m.since : 0;
    let ahead = 0;
    for (let i = 0; i < video.buffered.length; i++)
      if (
        video.buffered.start(i) <= video.currentTime &&
        video.buffered.end(i) >= video.currentTime
      )
        ahead = video.buffered.end(i) - video.currentTime;
    const quality = video.getVideoPlaybackQuality();
    return {
      stalls: m.waiting,
      stalledSeconds: Math.round(((m.stalledMs + open) / 1000) * 10) / 10,
      ahead: Math.round(ahead * 10) / 10,
      time: video.currentTime,
      height: video.videoHeight,
      frames: quality.totalVideoFrames,
      dropped: quality.droppedVideoFrames,
      log: m.log,
    };
  });
}

export async function cut(page: Page, seconds: number, conditions?: Conditions) {
  const session = await emulation(page);
  const set = (offline: boolean) =>
    session.send('Network.emulateNetworkConditions', {
      offline,
      latency: offline ? 0 : (conditions?.latency ?? 0),
      downloadThroughput: offline ? -1 : (conditions?.bandwidth ?? -1),
      uploadThroughput: -1,
    });
  await set(true);
  await new Promise((done) => setTimeout(done, seconds * 1000));
  await set(false);
}

export async function downloaded(page: Page) {
  return page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.includes('/live/'))
      .reduce((sum, entry) => sum + ((entry as PerformanceResourceTiming).transferSize || 0), 0),
  );
}

export const pause = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));
