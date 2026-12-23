import net from "node:net";

// Une liste par famille : dans une liste commune, la règle ::ffff:0:0/96 bloquerait aussi toutes les adresses IPv4.
const V4 = new net.BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]])
  V4.addSubnet(a, n, "ipv4");
const V6 = new net.BlockList();
for (const [a, n] of [["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) V6.addSubnet(a, n, "ipv6");

/** Vrai pour toute adresse qui n'est pas publique (réseau local, machine elle-même…). */
export const isPrivateAddress = (ip) => (net.isIPv6(ip) ? V6.check(ip, "ipv6") : V4.check(ip, "ipv4"));
