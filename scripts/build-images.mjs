// Makes small static copies of every image in the media library, before `next build` / `next dev`.
// Static files are free of Vercel's image-optimization, origin-transfer and Blob-read limits.
//
// Output (both gitignored): public/m/<hash>-<width>.webp, public/m/<hash>-og.jpg (link previews)
// and lib/media-manifest.json, which lib/image-loader.ts uses to pick a copy.
// Finished copies are kept in .next/cache, which Vercel restores between builds.
import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import nextEnv from "@next/env"
import pg from "pg"
import sharp from "sharp"

const RECIPE = 1 // bump to regenerate every copy after changing the settings below
const WIDTHS = [480, 960, 1600] // keep in step with images.deviceSizes in next.config.ts
const ANIMATED_WIDTH = 800
const CONCURRENCY = 6

const root = path.resolve(import.meta.dirname, "..")
const outDir = path.join(root, "public/m")
const cacheDir = path.join(root, ".next/cache/media-copies")
const manifestPath = path.join(root, "lib/media-manifest.json")

nextEnv.loadEnvConfig(root)
const storeId = process.env.BLOB_READ_WRITE_TOKEN?.match(/^vercel_blob_rw_([a-z\d]+)_[a-z\d]+$/i)?.[1]?.toLowerCase()
// Same address, and same override, as @payloadcms/storage-vercel-blob
const blobUrl = process.env.STORAGE_VERCEL_BLOB_BASE_URL || (storeId && `https://${storeId}.public.blob.vercel-storage.com`)
if (!blobUrl && process.env.VERCEL) throw new Error("[images] BLOB_READ_WRITE_TOKEN is missing, so no originals can be read")

const sha = (data) => crypto.createHash("sha256").update(data).digest("hex").slice(0, 16)

async function readMedia() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 20_000 })
  await client.connect()
  try {
    await client.query("BEGIN READ ONLY")
    const { rows } = await client.query(
      `SELECT filename, url, filesize::float8 AS filesize, updated_at FROM media
       WHERE filename IS NOT NULL AND (mime_type IS NULL OR mime_type LIKE 'image/%') ORDER BY id`
    )
    return rows
  } finally {
    await client.end()
  }
}

async function readOriginal(row) {
  if (row.url?.startsWith("/images/")) return fs.readFile(path.join(root, "public", decodeURIComponent(row.url)))
  if (!blobUrl) return fs.readFile(path.join(root, "public/uploads", row.filename))

  // The query string skips the CDN's copy of an older file with the same name
  const url = `${blobUrl}/${encodeURIComponent(row.filename)}?v=${row.updated_at.getTime()}`
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (err) {
      if (attempt === 3) throw err
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
    }
  }
}

async function makeCopies(original) {
  const hash = sha(Buffer.concat([Buffer.from(`${RECIPE}:`), original]))
  const meta = await sharp(original).metadata()
  const animated = (meta.pages ?? 1) > 1
  // Vector files have no real pixel size, so draw them large enough for the widest copy
  const density = meta.format === "svg" ? Math.min(2400, Math.ceil((72 * WIDTHS.at(-1)) / meta.width)) : undefined
  const open = (options) => sharp(original, { density, ...options }).rotate()

  const fullWidth = density ? WIDTHS.at(-1) : meta.autoOrient.width
  const limits = animated ? [ANIMATED_WIDTH] : WIDTHS
  const widths = [...new Set(limits.map((w) => Math.min(w, fullWidth)))]

  await Promise.all([
    ...widths.map((width) =>
      open({ animated })
        .resize({ width })
        .webp(animated ? { quality: 60, effort: 3 } : { quality: 78 })
        .toFile(path.join(cacheDir, `${hash}-${width}.webp`))
    ),
    open()
      .resize({ width: 1200, withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 78, mozjpeg: true })
      .toFile(path.join(cacheDir, `${hash}-og.jpg`)),
  ])
  return { h: hash, w: widths }
}

const filesOf = ({ h, w }) => [...w.map((width) => `${h}-${width}.webp`), `${h}-og.jpg`]

const started = Date.now()
const rows = await readMedia()
await fs.mkdir(cacheDir, { recursive: true })
const index = JSON.parse(await fs.readFile(path.join(cacheDir, "index.json"), "utf8").catch(() => "{}"))
const cached = new Set(await fs.readdir(cacheDir))

const manifest = {}
const nextIndex = {}
let made = 0
let failed = 0

async function processRow(row) {
  const key = sha(JSON.stringify([RECIPE, row.filename, row.url, row.filesize, row.updated_at]))
  let copies = index[key]
  try {
    if (!copies || !filesOf(copies).every((file) => cached.has(file))) {
      copies = await makeCopies(await readOriginal(row))
      made++
    }
    nextIndex[key] = copies
  } catch (err) {
    failed++
    copies = null // the site shows the original instead
    console.warn(`[images] ${row.filename}: ${err.message}; using the original`)
  }
  // `s` lets lib/rebuild.ts notice a file that was replaced under the same name
  const entry = { ...copies, s: row.filesize }
  manifest[`/api/media/file/${row.filename}`] = entry
  if (row.url?.startsWith("/images/")) manifest[decodeURIComponent(row.url)] = entry
}

const queue = [...rows]
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) await processRow(queue.shift())
  })
)

// Publish exactly the current copies, and drop the ones nothing uses any more
const wanted = new Set(Object.values(nextIndex).flatMap(filesOf))
await fs.rm(outDir, { recursive: true, force: true })
await fs.mkdir(outDir, { recursive: true })
await Promise.all([...wanted].map((file) => fs.copyFile(path.join(cacheDir, file), path.join(outDir, file))))
await Promise.all(
  [...cached].filter((file) => file !== "index.json" && !wanted.has(file)).map((file) => fs.rm(path.join(cacheDir, file)))
)
await fs.writeFile(path.join(cacheDir, "index.json"), JSON.stringify(nextIndex))
const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)))
await fs.writeFile(manifestPath, JSON.stringify(sorted))

console.log(
  `[images] ${rows.length} images: ${made} made, ${rows.length - made - failed} from cache, ${failed} failed, ` +
    `${wanted.size} files in ${((Date.now() - started) / 1000).toFixed(1)}s`
)
