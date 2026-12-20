// Admin identity. Cloudflare Access logs the owner in and adds a signed JWT header; this file
// checks it. Never trust the header's presence: anyone can send it through the front-end Worker.
// `ctx.access` isn't used because it doesn't cross the service binding from chat-portfolio-web.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { log } from "./log";

export type AdminIdentity = { email: string };
export type AccessConfig = {
  teamDomain: string; // https://<team>.cloudflareaccess.com, no trailing slash
  audiences: string[]; // Access application AUD tag(s)
  allowedEmails: string[]; // lowercase
  devEmail?: string; // local only, see identify()
};

// jose caches the keys and refetches when Access rotates them (about every 6 weeks).
const jwksCache = new Map<string, JWTVerifyGetKey>();
function remoteJwks(teamDomain: string): JWTVerifyGetKey {
  let jwks = jwksCache.get(teamDomain);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    jwksCache.set(teamDomain, jwks);
  }
  return jwks;
}

export const parseList = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export function accessConfig(env: Env): AccessConfig {
  return {
    teamDomain: (env.ACCESS_TEAM_DOMAIN ?? "").replace(/\/+$/, ""),
    audiences: parseList(env.ACCESS_AUD),
    allowedEmails: parseList(env.ADMIN_EMAILS).map((e) => e.toLowerCase()),
    devEmail: env.ADMIN_DEV_EMAIL || undefined,
  };
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** The admin's identity, or null. Fails closed: missing config means nobody is admin. */
export async function identify(
  request: Request,
  config: AccessConfig,
  jwks?: JWTVerifyGetKey,
): Promise<AdminIdentity | null> {
  // Local dev without Access. The host check makes the variable useless if it ever leaks to production.
  if (config.devEmail && LOCAL_HOSTS.has(new URL(request.url).hostname)) {
    return { email: config.devEmail.toLowerCase() };
  }
  if (!config.teamDomain || config.audiences.length === 0 || config.allowedEmails.length === 0) {
    log("warn", "admin_not_configured");
    return null;
  }
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, jwks ?? remoteJwks(config.teamDomain), {
      issuer: config.teamDomain,
      audience: config.audiences,
      algorithms: ["RS256"], // Access signs RS256; pinning stops a token choosing HS256 or none
    });
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : null;
    if (!email || !config.allowedEmails.includes(email)) {
      log("warn", "admin_email_rejected");
      return null;
    }
    return { email };
  } catch (err) {
    log("warn", "admin_token_rejected", {
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
