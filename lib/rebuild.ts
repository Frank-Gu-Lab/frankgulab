import { after } from "next/server"
import type { Payload } from "payload"
import { manifest } from "./image-loader"

/** True when the media library has an image this deployment was built without */
export async function hasNewImages(payload: Payload) {
  const { docs } = await payload.find({
    collection: "media",
    depth: 0,
    pagination: false,
    select: { filename: true, filesize: true, mimeType: true },
  })
  return (docs as { filename?: string | null; filesize?: number | null; mimeType?: string | null }[]).some((doc) => {
    if (!doc.filename || (doc.mimeType && !doc.mimeType.startsWith("image/"))) return false
    const built = manifest[`/api/media/file/${doc.filename}`]
    return !built || built.s !== (doc.filesize ?? null)
  })
}

/**
 * Starts a new deployment if there are images without static copies yet (see scripts/build-images.mjs).
 * Runs on publish rather than on upload: a build that started before a publish would go live without it.
 */
export function rebuildIfNewImages(payload: Payload) {
  const hookUrl = process.env.DEPLOY_HOOK_URL
  if (!hookUrl || process.env.VERCEL_ENV !== "production") return
  try {
    // After the response, so the change is committed before the build reads the database
    after(async () => {
      try {
        if (!(await hasNewImages(payload))) return
        const res = await fetch(hookUrl, { method: "POST", signal: AbortSignal.timeout(10_000) })
        payload.logger.info(`[images] new images found, rebuild requested: HTTP ${res.status}`)
      } catch {
        // The error text can contain the hook URL, which is a secret
        payload.logger.error("[images] could not request a rebuild; new images keep using their originals")
      }
    })
  } catch {
    // no-op outside of a Next.js request context
  }
}
