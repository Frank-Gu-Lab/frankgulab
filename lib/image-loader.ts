import manifestJson from "./media-manifest.json"

/** h: content hash, w: widths that exist, s: size of the original. No h means no copies could be made. */
export type MediaCopies = { h?: string; w?: number[]; s: number | null }

export const manifest = manifestJson as Record<string, MediaCopies | undefined>

function copiesOf(src: string) {
  try {
    return manifest[decodeURIComponent(src.split("?")[0])]
  } catch {
    return undefined // not a valid encoded URL
  }
}

/** Used by every next/image. Anything without static copies (new uploads, other sites) keeps its own URL. */
export default function imageLoader({ src, width }: { src: string; width: number }) {
  const copies = copiesOf(src)
  if (!copies?.h || !copies.w) return src
  return `/m/${copies.h}-${copies.w.find((w) => w >= width) ?? copies.w[copies.w.length - 1]}.webp`
}

/** JPEG for link previews, since some sites can't show WebP or multi-megabyte GIFs */
export function previewImage(src: string) {
  const copies = copiesOf(src)
  return copies?.h ? `/m/${copies.h}-og.jpg` : src
}
