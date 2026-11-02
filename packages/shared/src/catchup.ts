// Xtream archives have minute precision. Keep provider wall time independent of
// both the browser's and the operating system's timezone (including DST).
export function archiveDate(timestamp: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp * 1000));
  const part = (name: string) => parts.find((p) => p.type === name)!.value;
  return `${part('year')}-${part('month')}-${part('day')}:${part('hour')}-${part('minute')}`;
}

export function archiveId(channelId: string, start: number, end: number) {
  return `catchup:${channelId}:${start}:${end}`;
}
