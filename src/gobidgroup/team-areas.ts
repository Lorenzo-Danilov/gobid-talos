import { resolve } from "node:path";

interface AreaOwner { readonly slug: string; readonly area?: readonly string[] }

function areaKey(value: string, cwd: string): string {
  return resolve(cwd, value.trim().replaceAll("\\", "/")).replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

function overlaps(a: string, b: string): boolean {
  return !a || !b || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function disjointAreas(members: readonly AreaOwner[], cwd = process.cwd()): { readonly disjoint: boolean; readonly detail: string } {
  if (members.length < 2) return { disjoint: true, detail: "un solo collaboratore" };
  const missing = members.filter((member) => !member.area?.length).map((member) => member.slug);
  if (missing.length) return { disjoint: false, detail: `senza area dichiarata: ${missing.join(", ")}` };
  const owned: { slug: string; path: string; display: string }[] = [];
  for (const member of members) {
    for (const raw of member.area ?? []) {
      if (!raw.trim() || /[*?\[\]{}]/.test(raw)) return { disjoint: false, detail: `area non concreta in ${member.slug}` };
      const path = areaKey(raw, cwd);
      const clash = owned.find((other) => other.slug !== member.slug && overlaps(other.path, path));
      if (clash) return { disjoint: false, detail: `${member.slug} e ${clash.slug} si contendono ${clash.display}` };
      owned.push({ slug: member.slug, path, display: raw });
    }
  }
  return { disjoint: true, detail: owned.map((owner) => `${owner.slug}:${owner.path}`).join(" ") };
}
