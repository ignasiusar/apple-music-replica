export function directFromProxy(url?: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url, typeof window !== "undefined" ? window.location.origin : "http://localhost");
    const target = parsed.searchParams.get("url");
    return target || url;
  } catch {
    return url;
  }
}

export function resolveSizedArtwork(
  template?: string | null,
  fallbackUrl?: string | null,
  size = 600,
): string | undefined {
  if (template && template.includes("{w}") && template.includes("{h}")) {
    return template.replace(/\{w\}/g, String(size)).replace(/\{h\}/g, String(size));
  }
  return fallbackUrl || undefined;
}
