import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  selectedNetworks,
  peerInNetwork,
  networkSubnet,
  loopbackNetworks,
  managementNetwork,
} from '../apps/server/src/network.js';

const lan = {
  name: 'Ethernet',
  address: '192.168.1.140',
  netmask: '255.255.255.0',
  cidr: '192.168.1.140/24',
};
const vpn = {
  name: 'Hamachi',
  address: '25.27.183.33',
  netmask: '255.0.0.0',
  cidr: '25.27.183.33/8',
};

test('management admits private LAN interfaces and excludes public and VPN interfaces', () => {
  assert.equal(managementNetwork(lan), true);
  assert.equal(managementNetwork(vpn), false);
  assert.equal(managementNetwork({ ...lan, name: 'VPN', address: '10.8.0.1' }), false);
  assert.equal(managementNetwork({ ...lan, address: '8.8.8.8' }), false);
  assert.equal(managementNetwork({ ...lan, address: '172.16.0.1' }), true);
  assert.equal(managementNetwork({ ...lan, address: '172.32.0.1' }), false);
});
test('all networks includes Ethernet and Hamachi, and a single selection stays isolated', () => {
  assert.equal(loopbackNetworks('127.0.0.1,127.0.0.2').length, 2);
  assert.throws(() => loopbackNetworks('127.0.0.1,192.168.1.140'));
  assert.equal(selectedNetworks('all', [lan, vpn]).length, 2);
  assert.deepEqual(selectedNetworks(vpn.address, [lan, vpn]), [vpn]);
  assert.equal(selectedNetworks('all', [lan, lan, vpn]).length, 2);
  assert.throws(() => selectedNetworks('10.0.0.1', [lan, vpn]));
});
test('Hamachi peers are accepted without treating the host address as a /24', () => {
  assert.equal(networkSubnet(vpn), '25.0.0.0/8');
  assert.equal(peerInNetwork('25.200.80.4', vpn), true);
  assert.equal(peerInNetwork('::ffff:25.200.80.4', vpn), true);
  assert.equal(peerInNetwork('192.168.1.10', vpn), false);
  assert.equal(peerInNetwork('1.2.3.4', vpn), false);
});
test('LAN admission remains scoped despite broad pre-existing firewall rules', () => {
  assert.equal(networkSubnet(lan), '192.168.1.0/24');
  assert.equal(peerInNetwork('192.168.1.80', lan), true);
  for (const peer of ['192.168.2.1', '8.8.8.8', '25.1.2.3', 'bad', '::1', undefined])
    assert.equal(peerInNetwork(peer, lan), false);
});
