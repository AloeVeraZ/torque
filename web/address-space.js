// Chrome's Local Network Access asks each fetch to a robot where it is: 'loopback' for this computer (127.x, localhost, ::1,
// as the simulated hub in tests/fixtures/web-hub.cjs) and 'local' for a robot on the network, as a real hub at 192.168.43.1. A host may carry its port.
// Chrome blocks a request whose named space doesn't match the address it reaches.
export const addressSpace=host=>/^(127(\.\d+){3}|localhost|\[::1\]|::1)(:\d+)?$/i.test(String(host||'').trim())?'loopback':'local';
