// A missing segment, timeout or stalled buffer does not establish a codec failure.
const formatErrors = new Set([
  'manifestIncompatibleCodecsError',
  'bufferAddCodecError',
  'bufferIncompatibleCodecsError',
  'bufferAppendError',
  'bufferAppendingError',
  'fragParsingError',
]);

export function isLocalFormatError(error: { fatal: boolean; details: string }) {
  return error.fatal && formatErrors.has(error.details);
}
