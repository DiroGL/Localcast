export function plainAssistantText(value: string) {
  return value
    .replace(/\\([*_`\[\]])/g, '$1')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^[ \t]*#{1,6}\s+/gm, '')
    .trim();
}
