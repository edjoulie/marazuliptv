import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore module JavaScript du relais
import { isPrivateAddress } from "../relay/private.mjs";

test("filtre du relais : le public passe, le réseau local non", () => {
  for (const ip of ["93.184.216.34", "1.1.1.1", "172.67.1.1", "2606:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
  for (const ip of ["127.0.0.1", "192.168.0.9", "10.1.2.3", "172.20.0.1", "169.254.1.1", "0.0.0.0", "::1", "::ffff:192.168.0.9", "::ffff:8.8.8.8", "fe80::1", "fd00::1"])
    assert.equal(isPrivateAddress(ip), true, ip);
});
