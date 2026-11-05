import { isIP } from 'node:net';
import type { NetworkOption } from '../../../packages/shared/src/index.js';

export function managementNetwork(network: NetworkOption): boolean {
  return (
    /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(network.address) &&
    !/hamachi|vpn|tun|tap/i.test(network.name)
  );
}

export function loopbackNetworks(value = '127.0.0.1'): NetworkOption[] {
  return value
    .split(',')
    .map((address) => address.trim())
    .map((address) => {
      if (isIP(address) !== 4 || !address.startsWith('127.'))
        throw new Error('Las pruebas solo pueden escuchar en loopback.');
      return { name: `Prueba ${address}`, address, netmask: '255.0.0.0', cidr: `${address}/8` };
    });
}

export function selectedNetworks(address: string, available: NetworkOption[]): NetworkOption[] {
  const selected = address === 'all' ? available : available.filter((n) => n.address === address);
  const unique = [...new Map(selected.map((n) => [n.address, n])).values()];
  if (!unique.length)
    throw new Error(
      'No hay interfaces disponibles. Activa tu red o Hamachi y vuelve a guardar los ajustes.',
    );
  return unique;
}

function ipv4(value: string): number | null {
  const normalized = value.startsWith('::ffff:') ? value.slice(7) : value;
  if (isIP(normalized) !== 4) return null;
  return normalized.split('.').reduce((n, octet) => ((n << 8) | Number(octet)) >>> 0, 0);
}
export function peerInNetwork(peer: string | undefined, network: NetworkOption): boolean {
  if (!peer) return false;
  const address = ipv4(peer),
    local = ipv4(network.address),
    mask = ipv4(network.netmask);
  return (
    address !== null &&
    local !== null &&
    mask !== null &&
    (address & mask) >>> 0 === (local & mask) >>> 0
  );
}

export function networkSubnet(network: NetworkOption): string {
  const address = ipv4(network.address),
    mask = ipv4(network.netmask);
  if (address === null || mask === null)
    throw new Error('La interfaz no tiene una dirección IPv4 válida.');
  const bits = mask.toString(2).padStart(32, '0');
  if (!/^1*0*$/.test(bits)) throw new Error('La máscara de red no es válida.');
  const base = (address & mask) >>> 0;
  return (
    [24, 16, 8, 0].map((shift) => (base >>> shift) & 255).join('.') +
    '/' +
    bits.replace(/0/g, '').length
  );
}
