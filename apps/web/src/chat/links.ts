export type LinkPolicy = { ownerDomains: string[]; sourceUrls: string[] };

// Only https links to the owner's hosts, or the exact URL of a source cited by this message.
export function isAllowedLink(href: string, { ownerDomains, sourceUrls }: LinkPolicy): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (sourceUrls.includes(href)) return true;
  return ownerDomains.some((d) => url.hostname === d || url.hostname.endsWith(`.${d}`));
}
