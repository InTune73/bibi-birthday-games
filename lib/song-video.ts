// A host may paste a standard watch link, a share link, or a video ID.
export function videoId(input: string) {
  const value = input.trim();
  if (/^[\w-]{11}$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    const domain = url.hostname.replace(/^(www|music|m)\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    const candidate = domain === 'youtu.be' ? parts[0] :
      ['youtube.com','youtube-nocookie.com'].includes(domain)
        ? (['embed','live','shorts'].includes(parts[0]) ? parts[1] : url.searchParams.get('v')) : '';
    return candidate && /^[\w-]{11}$/.test(candidate) ? candidate : '';
  } catch { return ''; }
}
export function videoUrl(id?: string) {
  return id ? 'https://www.youtube.com/watch?v=' + id : '';
}
