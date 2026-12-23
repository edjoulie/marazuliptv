const BUSY = [502, 503, 504];

/** Coupure passagère du serveur IPTV ou du relais : on réessaie avant d'afficher une erreur. */
export async function withRetry(run: () => Promise<Response>, delays = [1000, 3000, 6000]): Promise<Response> {
  for (let i = 0; ; i++) {
    const last = i >= delays.length;
    try {
      const res = await run();
      if (!BUSY.includes(res.status)) return res;
      if (last) throw new Error(`Ton fournisseur TV ne répond pas (${res.status}). C'est souvent passager : réessaie dans quelques minutes.`);
    } catch (e) {
      if (last) throw e;
    }
    await new Promise((r) => setTimeout(r, delays[i]));
  }
}
