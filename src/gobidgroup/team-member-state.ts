import type { TeamMember } from "./team-session.js";

export function memberSettled(member: Pick<TeamMember, "status">): boolean {
  return member.status === "completed" || member.status === "failed";
}
