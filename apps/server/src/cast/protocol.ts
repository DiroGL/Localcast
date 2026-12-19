// CASTV2 framing: a 4-byte big-endian length followed by one protobuf `CastMessage`.
// Only string payloads of this seven-field message are used, so no protobuf library is needed.
export interface CastMessage {
  source: string;
  destination: string;
  namespace: string;
  payload: string;
}

const MAX_FRAME = 64 * 1024;

function varint(value: number) {
  const bytes = [];
  while (value > 0x7f) {
    bytes.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  bytes.push(value);
  return Buffer.from(bytes);
}

function text(field: number, value: string) {
  const bytes = Buffer.from(value, 'utf8');
  return Buffer.concat([Buffer.from([(field << 3) | 2]), varint(bytes.length), bytes]);
}

export function encodeFrame(message: CastMessage): Buffer {
  const body = Buffer.concat([
    Buffer.from([0x08, 0]), // protocol_version: CASTV2_1_0
    text(2, message.source),
    text(3, message.destination),
    text(4, message.namespace),
    Buffer.from([0x28, 0]), // payload_type: STRING
    text(6, message.payload),
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, body]);
}

function decodeMessage(body: Buffer): CastMessage {
  let offset = 0;
  const number = () => {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      if (offset >= body.length) break;
      const byte = body[offset++];
      value += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) return value;
    }
    throw new Error('Mensaje Cast no válido.');
  };
  const message: CastMessage = { source: '', destination: '', namespace: '', payload: '' };
  const fields: Record<number, keyof CastMessage> = {
    2: 'source',
    3: 'destination',
    4: 'namespace',
    6: 'payload',
  };
  while (offset < body.length) {
    const key = number();
    if ((key & 7) === 0) number();
    else if ((key & 7) === 2) {
      const length = number();
      if (offset + length > body.length) throw new Error('Mensaje Cast no válido.');
      const name = fields[key >>> 3];
      if (name) message[name] = body.toString('utf8', offset, offset + length);
      offset += length;
    } else throw new Error('Mensaje Cast no válido.');
  }
  return message;
}

export class FrameDecoder {
  private buffer = Buffer.alloc(0);
  push(chunk: Buffer): CastMessage[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const messages: CastMessage[] = [];
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32BE(0);
      if (length > MAX_FRAME) throw new Error('Mensaje Cast demasiado grande.');
      if (this.buffer.length < 4 + length) break;
      messages.push(decodeMessage(this.buffer.subarray(4, 4 + length)));
      this.buffer = this.buffer.subarray(4 + length);
    }
    return messages;
  }
}
