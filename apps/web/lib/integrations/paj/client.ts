import "server-only";

import { z } from "zod";

import { buildPajLoginRequest } from "./login-request";

const baseUrl = "https://connect.paj-gps.de/";
const cacheMs = 60_000;
const sessionMs = 10 * 60_000;

const loginResponse = z.object({ success: z.object({ token: z.string().min(1) }) });
const deviceId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const devicesResponse = z.object({
  success: z.array(z.object({ id: deviceId, name: z.string().nullable().optional() })),
});
const positionsResponse = z.object({ success: z.array(z.unknown()) });
const positionSchema = z.object({
  iddevice: deviceId,
  lat: z.union([z.number(), z.string().trim().min(1)]).pipe(z.coerce.number<string | number>().min(-90).max(90)),
  lng: z.union([z.number(), z.string().trim().min(1)]).pipe(z.coerce.number<string | number>().min(-180).max(180)),
  dateunix: z.coerce.number().int().positive(),
});

class PajRequestError extends Error {
  constructor(readonly status: number) {
    super("PAJ request failed");
  }
}

async function request(path: string | URL, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(new URL(path, baseUrl), {
    ...init,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: { Accept: "application/json", ...init.headers },
  });
  if (!response.ok) throw new PajRequestError(response.status);
  return response.json();
}

export function pajIsConfigured(storeSlug: string): boolean {
  return process.env.PAJ_STORE_SLUG === storeSlug && Boolean(process.env.PAJ_EMAIL && process.env.PAJ_PASSWORD);
}

let session: { token: string; expiresAt: number } | undefined;
async function getToken() {
  if (session && session.expiresAt > Date.now()) return session.token;
  const login = buildPajLoginRequest(baseUrl, {
    email: process.env.PAJ_EMAIL!,
    password: process.env.PAJ_PASSWORD!,
  });
  const result = loginResponse.parse(await request(login.url, login.init));
  session = { token: result.success.token, expiresAt: Date.now() + sessionMs };
  return session.token;
}

async function fetchDevices() {
  const headers = { Authorization: "Bearer " + await getToken() };
  return devicesResponse.parse(await request("api/v1/device", { headers })).success;
}

async function loadFleet() {
  const devices = await fetchDevices();
  const positions = [];
  for (let offset = 0; offset < devices.length; offset += 100) {
    const ids = devices.slice(offset, offset + 100).map((device) => device.id);
    const payload = positionsResponse.parse(await request("api/v1/trackerdata/getalllastpositions", {
      method: "POST",
      headers: { Authorization: "Bearer " + await getToken(), "Content-Type": "application/json" },
      body: JSON.stringify({ deviceIDs: ids, fromLastPoint: false }),
    }));
    for (const raw of payload.success) {
      const result = positionSchema.safeParse(raw);
      const now = Date.now();
      if (!result.success || !ids.includes(result.data.iddevice)) continue;
      const { iddevice, lat, lng, dateunix } = result.data;
      const timestamp = dateunix * 1000;
      if (timestamp > now + 60_000) continue;
      positions.push({ deviceId: String(iddevice), lat, lng, timestamp });
    }
  }
  return { devices, positions };
}

type Fleet = Awaited<ReturnType<typeof loadFleet>>;
let cached: { value: Fleet; at: number } | undefined;
let pending: Promise<{ fleet: Fleet | null; available: boolean }> | undefined;

export async function getPajFleet(storeSlug: string) {
  if (!pajIsConfigured(storeSlug)) return { fleet: null, available: false };
  if (cached && Date.now() - cached.at < cacheMs) return { fleet: cached.value, available: true };
  if (!pending) {
    pending = (async () => {
      try {
        let value;
        try {
          value = await loadFleet();
        } catch (error) {
          if (!(error instanceof PajRequestError) || error.status !== 401) throw error;
          session = undefined;
          value = await loadFleet();
        }
        cached = { value, at: Date.now() };
        return { fleet: value, available: true };
      } catch {
        // Never log provider payloads, request URLs or exact positions.
        return { fleet: cached?.value ?? null, available: false };
      }
    })().finally(() => { pending = undefined; });
  }
  return pending;
}
