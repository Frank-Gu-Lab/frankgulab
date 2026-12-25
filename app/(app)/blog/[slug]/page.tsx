import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { notFound } from "next/navigation"
import { getPayload } from "payload"
import config from "@payload-config"
import { RichText } from "@payloadcms/richtext-lexical/react"
import type { SerializedEditorState } from "lexical"
import { Linkedin } from "lucide-react"
import { Navbar } from "@/components/layout/navbar"
import { Footer } from "@/components/layout/footer"
import { previewImage } from "@/lib/image-loader"
import { getSiteSettings } from "@/lib/site-settings"

export const revalidate = 3600

interface Props {
  params: Promise<{ slug: string }>
}

const SITE_URL = "https://frankgulab.com"

// Without this the page is rendered on every visit; posts published later are cached on first visit
export async function generateStaticParams() {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: "posts",
    depth: 0,
    pagination: false,
    where: { _status: { equals: "published" } },
  })
  return docs.map((doc) => ({ slug: doc.slug as string }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: "posts",
    limit: 1,
    where: { and: [{ slug: { equals: slug } }, { _status: { equals: "published" } }] },
  })
  const doc = docs[0]
  if (!doc) return {}

  const s = await getSiteSettings()
  const title = `${doc.title} | ${s.labName}`
  const description = (doc.excerpt as string | null) ?? s.missionStatement
  const cover =
    doc.coverImage && typeof doc.coverImage === "object"
      ? ((doc.coverImage as { url?: string | null }).url ?? null)
      : null
  const images = cover
    ? [{ url: previewImage(cover), alt: doc.title }]
    : [{ url: "/api/og", width: 1200, height: 630, alt: title }]

  return {
    title,
    description,
    alternates: { canonical: `/blog/${slug}` },
    openGraph: {
      title,
      description,
      siteName: s.labName,
      type: "article",
      url: `/blog/${slug}`,
      publishedTime: (doc.publishedAt as string | null) ?? undefined,
      images,
    },
    twitter: { card: "summary_large_image", title, description, images: images.map((i) => i.url) },
  }
}

export default async function BlogPostPage({ params }: Props) {
  const { slug } = await params
  const payload = await getPayload({ config })

  let post: {
    title: string
    excerpt: string | null
    publishedAt: string | null
    coverImageUrl: string | null
    authorName: string | null
    body: SerializedEditorState | null
  } | null = null

  try {
    const { docs } = await payload.find({
      collection: "posts",
      limit: 1,
      where: {
        and: [
          { slug: { equals: slug } },
          { _status: { equals: "published" } },
        ],
      },
    })

    if (!docs[0]) return notFound()

    const doc = docs[0]
    const coverImageUrl =
      doc.coverImage && typeof doc.coverImage === "object"
        ? ((doc.coverImage as { url?: string | null }).url ?? null)
        : null

    const author = doc.author && typeof doc.author === "object" ? doc.author as { preferredFirstName?: string; lastInitial?: string } : null
    const authorName = author
      ? [author.preferredFirstName, author.lastInitial].filter(Boolean).join(" ")
      : null

    const dateStr = doc.publishedAt
      ? new Date(doc.publishedAt as string).toLocaleDateString("en-CA", {
          year: "numeric",
          month: "long",
          day: "numeric",
        })
      : null

    post = {
      title: doc.title,
      excerpt: (doc.excerpt as string | null) ?? null,
      publishedAt: dateStr,
      coverImageUrl,
      authorName,
      body: (doc.body as SerializedEditorState | null) ?? null,
    }
  } catch {
    notFound()
  }

  if (!post) return notFound()

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-3xl px-6 py-16 lg:px-8">
        <Link
          href="/blog"
          className="font-body text-sm text-dark-grey hover:text-ink"
        >
          ← All posts
        </Link>

        <h1 className="mt-8 font-heading text-4xl font-semibold leading-tight tracking-[-0.02em] text-ink md:text-5xl">
          {post.title}
        </h1>

        <div className="mt-4 flex items-center justify-between gap-4">
          <p className="font-body text-base text-dark-grey">
            {[post.publishedAt, post.authorName].filter(Boolean).join(" · ")}
          </p>
          <a
            href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(`${SITE_URL}/blog/${slug}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Share on LinkedIn"
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 font-body text-sm text-grey transition-colors hover:border-[#0A66C2]/40 hover:text-[#0A66C2]"
          >
            <Linkedin className="h-3.5 w-3.5" />
            Share
          </a>
        </div>

        {post.coverImageUrl && (
          <div className="relative mt-8 h-72 w-full overflow-hidden rounded-2xl md:h-96">
            <Image
              src={post.coverImageUrl}
              alt={post.title}
              fill
              sizes="(max-width: 768px) 100vw, 704px"
              className="object-cover"
              priority
            />
          </div>
        )}

        {post.body && (
          <div className="blog-body mt-12 font-body text-ink">
            <RichText data={post.body as SerializedEditorState} />
          </div>
        )}
      </main>
      <Footer />
    </div>
  )
}
