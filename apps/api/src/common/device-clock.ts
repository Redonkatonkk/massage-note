/**
 * How far a device's clock may differ from the server's and still be used. The device's time decides which business
 * day is "today", and only today's records are open to employees, so a request that sets `X-Device-Time` to another
 * day must not reach that day. Beyond the tolerance the server's time is used with the device's time zone; a slow or
 * fast device clock within it keeps the device's date, as before.
 *
 * Tests that replay fixed dates through the HTTP layer raise `maxSkewMs` in their setup; nothing in production does.
 */
export const deviceClockPolicy = { maxSkewMs: 10 * 60_000 };

export function trustedDeviceInstant(device: Date, serverNow: number = Date.now()): Date {
  return Math.abs(device.getTime() - serverNow) <= deviceClockPolicy.maxSkewMs
    ? device
    : new Date(serverNow);
}
