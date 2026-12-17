/** Compact public codes. The full mapping is documented in docs/ERRORES.md. */
const errors: [string, string, string, RegExp][] = [
  [
    'MEDIA-001',
    'E101',
    'El vídeo se ha interrumpido. Reintenta.',
    /La fuente dejó de enviar datos/i,
  ],
  [
    'STORAGE-001',
    'E401',
    'El búfer está lleno. Vuelve a abrir el contenido.',
    /límite de espacio temporal/i,
  ],
  [
    'STORAGE-002',
    'E402',
    'No queda espacio en disco. Libera espacio.',
    /ENOSPC|no space left|espacio (?:libre|en disco)/i,
  ],
  [
    'STORAGE-003',
    'E403',
    'Acceso a archivos bloqueado. Revisa los permisos.',
    /EACCES|acceso denegado/i,
  ],
  [
    'NETWORK-001',
    'E301',
    'Permiso de emisión perdido. Pulsa Emitir de nuevo.',
    /Se perdió la autorización del firewall/i,
  ],
  ['NETWORK-002', 'E302', 'Selecciona una red en Ajustes.', /Selecciona la interfaz de red/i],
  [
    'SOURCE-001',
    'E201',
    'Acceso rechazado. Revisa tu cuenta.',
    /\b(?:401|403)\b|unauthorized|forbidden/i,
  ],
  [
    'SOURCE-002',
    'E202',
    'Límite del servicio alcanzado. Espera y reintenta.',
    /\b429\b|too many requests|cuota|rate.limit/i,
  ],
  [
    'SOURCE-004',
    'E204',
    'La fuente no está disponible. Reintenta más tarde.',
    /HTTP (?:error )?50[0234]|Server returned 50[0234]/i,
  ],
  [
    'NETWORK-003',
    'E303',
    'No se pudo conectar con el servicio. Reintenta.',
    /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|connection (?:timed out|reset|refused)|network error|failed to fetch|fetch failed|no se pudo conectar/i,
  ],
  [
    'SOURCE-003',
    'E203',
    'La fuente tarda en responder. Reintenta.',
    /tiempo de espera|timed? ?out|no produjo vídeo a tiempo/i,
  ],
  [
    'LIST-001',
    'E711',
    'No se pudo descargar la lista. Comprueba el enlace y la conexión.',
    /no se pudo descargar la lista|descarga ha superado|demasiadas redirecciones|enlace guardado/i,
  ],
  [
    'LIST-002',
    'E712',
    'La descarga no contiene una lista M3U válida. Revisa el enlace y tu acceso.',
    /lista no contiene entradas|lista vacía|enlace no es válido|enlace debe empezar|enlace HTTP/i,
  ],
  ['LIST-003', 'E713', 'La lista supera el límite de 512 MB.', /lista supera el máximo/i],
  [
    'LIST-004',
    'E714',
    'Cierra otros programas que usen la lista y revisa sus permisos.',
    /(?:EBUSY|EPERM).*\.m3u/i,
  ],
  [
    'LIST-005',
    'E715',
    'Espera a que termine la importación actual.',
    /importación actual|importación en curso/i,
  ],
  [
    'CHAT-001',
    'E901',
    'La clave no tiene acceso o el modelo no está disponible. Revisa Configurar asistente.',
    /clave no tiene acceso|modelo no disponible|conecta la clave|conecta gemini/i,
  ],
  [
    'CHAT-002',
    'E902',
    'La biblioteca o el modo han cambiado. Repite la pregunta.',
    /biblioteca .*cambiado/i,
  ],
  [
    'CHAT-003',
    'E903',
    'El modelo no respondió correctamente. Prueba otra conexión o la búsqueda básica.',
    /no pudo interpretar|consulta válida|tardó demasiado|no respondió en|no está disponible en español/i,
  ],
  [
    'MEDIA-002',
    'E102',
    'No se pudo iniciar el vídeo. Reinstala Localcast.',
    /No se pudo iniciar FFmpeg|Faltan FFmpeg|No se pudo iniciar la herramienta multimedia/i,
  ],
  [
    'MEDIA-004',
    'E104',
    'Formato no compatible. Prueba otro contenido.',
    /navegador.*(?:formato|reproducir)|formato.*(?:compatible|admite)|pista de vídeo compatible|malformed|unknown decoder|unsupported codec/i,
  ],
  [
    'MEDIA-003',
    'E103',
    'El proceso de vídeo se ha interrumpido. Reintenta.',
    /fuente no pudo emitirse|contenido terminó antes/i,
  ],
  [
    'PLAYER-001',
    'E304',
    'No se pudo cargar el vídeo. Reintenta.',
    /No se pudieron descargar los datos de vídeo|perdió la conexión al descargar/i,
  ],
  [
    'PLAYBACK-001',
    'E501',
    'Selecciona un contenido para reproducir.',
    /no hay contenido seleccionado/i,
  ],
  [
    'PLAYBACK-002',
    'E502',
    'Este directo no admite ese control.',
    /no se pueden pausar|no permite cambiar de posición/i,
  ],
  [
    'PLAYBACK-003',
    'E503',
    'Pista no disponible. Selecciona otra.',
    /pista seleccionada.*(?:disponible|compatible)/i,
  ],
  [
    'PLAYBACK-004',
    'E504',
    'Espera a que se prepare el contenido.',
    /espera a que|todavía no está preparada|pista no está preparada/i,
  ],
  [
    'SESSION-001',
    'E601',
    'Sesión caducada. Vuelve a abrir el panel.',
    /token|sesión|no autorizado/i,
  ],
  [
    'REQUEST-001',
    'E701',
    'Solicitud no válida. Revisa los datos.',
    /JSON no válida|petición es demasiado grande/i,
  ],
  [
    'STORAGE-004',
    'E404',
    'No se pudieron limpiar los archivos. Reinicia Localcast.',
    /limpieza de los archivos temporales/i,
  ],
];

export function describeError(input: unknown): string {
  const raw = input instanceof Error ? input.message : String(input ?? '');
  const message = raw
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[fuente privada]')
    .replace(/(Authorization|Cookie):[^\r\n]*/gi, '$1: [oculto]');
  if (/^E\d{3}\b/.test(message)) return message;
  const legacy = /^\[LC-([A-Z]+-\d{3})\]/.exec(message)?.[1];
  for (const [oldCode, code, text, pattern] of errors)
    if (legacy === oldCode || (!legacy && pattern.test(message))) return `${code} · ${text}`;
  return 'E001 · No se pudo completar la operación. Reintenta.';
}

export function isRecoverablePlaybackError(input: unknown) {
  return /^(?:E101|E103|E203|E204|E303|E304)\b/.test(describeError(input));
}
