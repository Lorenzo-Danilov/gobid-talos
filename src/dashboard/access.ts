import { randomBytes, timingSafeEqual } from "node:crypto";

export const dashboardKey = (): string => randomBytes(32).toString("hex");

export function sameKey(given: string | null | undefined, key: string): boolean {
  return typeof given === "string" && given.length === key.length && Buffer.byteLength(given) === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

const cookieName = (host: string): string => "talos-dashboard-" + (host.split(":")[1] ?? "80");

export const accessCookie = (host: string, key: string): string => `${cookieName(host)}=${key}; Path=/api; HttpOnly; SameSite=Strict`;

export function cookieKey(host: string, header: string | undefined): string | undefined {
  const start = cookieName(host) + "=";
  return header?.split(";").map(part => part.trim()).find(part => part.startsWith(start))?.slice(start.length);
}
