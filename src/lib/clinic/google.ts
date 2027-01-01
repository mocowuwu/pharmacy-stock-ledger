import { createPrivateKey, createSign } from "node:crypto";

/**
 * The three things the clinic asks of Google Calendar, as a service account: a
 * robot login the owner makes once and shares their calendars with. No Google
 * library, no consent screen, no token that lapses, and only outgoing requests,
 * so the clinic computer stays off the internet.
 */
export type Robot = { email: string; key: string };
export type GoogleEvent = {
  id: string;
  summary: string;
  location?: string;
  start: { dateTime: string };
  end: { dateTime: string };
};

export class GoogleRefusal extends Error {
  constructor(readonly status: number) {
    super(`google ${status}`);
  }
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3/calendars";
const TIMEOUT_MS = 20_000;

/** The JSON file Google hands out. Null when it is not one. */
export function readRobotFile(text: string): Robot | null {
  try {
    const file = JSON.parse(text) as Record<string, unknown>;
    if (file.type !== "service_account" || typeof file.client_email !== "string" || typeof file.private_key !== "string") return null;
    createPrivateKey(file.private_key);
    return { email: file.client_email, key: file.private_key };
  } catch {
    return null;
  }
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export async function connect(robot: Robot) {
  const now = Math.floor(Date.now() / 1000);
  const claim = `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url({
    iss: robot.email, scope: "https://www.googleapis.com/auth/calendar.events", aud: TOKEN_URL, iat: now, exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(claim).sign(robot.key, "base64url");
  const answer = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${claim}.${signature}` }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!answer.ok) throw new GoogleRefusal(answer.status);
  const { access_token: token } = (await answer.json()) as { access_token: string };

  const call = async (method: string, calendarId: string, path: string, body?: unknown) => {
    const response = await fetch(`${API}/${encodeURIComponent(calendarId)}/events${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.status;
  };

  return {
    /** Writes the event whether or not it is there already. The id is ours, so a repeat cannot double it. */
    async put(calendarId: string, event: GoogleEvent) {
      const body = { ...event, status: "confirmed" };
      let status = await call("PUT", calendarId, `/${event.id}`, body);
      if (status === 404) status = await call("POST", calendarId, "", body);
      if (status === 409) status = await call("PUT", calendarId, `/${event.id}`, body);
      if (status >= 300) throw new GoogleRefusal(status);
    },
    async remove(calendarId: string, eventId: string) {
      const status = await call("DELETE", calendarId, `/${eventId}`);
      // Already gone is what was wanted.
      if (status >= 300 && status !== 404 && status !== 410) throw new GoogleRefusal(status);
    },
  };
}
