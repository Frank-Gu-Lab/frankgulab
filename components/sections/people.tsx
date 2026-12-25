import { getPayload } from "payload"
import config from "@payload-config"
import { SectionLabel } from "@/components/ui/section-label"
import { PeopleGrid, type Person } from "@/components/sections/people-client"
import { LabPhotosCarousel, type LabPhoto } from "@/components/sections/lab-photos-carousel"

const ROLE_PRIORITY: Record<string, number> = {
  "Principal Investigator": 0,
  "Research Associate": 1,
  "Research Assistant": 2,
  "Postdoctoral Fellow": 3,
  "PhD Candidate": 4,
  "Lab Manager": 5,
  "MASc Student": 6,
  "MEng Student": 7,
  "Undergraduate Researcher": 8,
  "Visiting Scholar": 9,
}

export async function People() {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: "people",
    depth: 0,
    limit: 100,
    where: { _status: { equals: "published" } },
  })

  // Fetch raw media URLs directly — bypasses Payload's afterRead hook which
  // ignores stored url when filename is set and regenerates /api/media/file/<n>.
  const photoIds = docs.map(d => d.photo).filter((v): v is number => typeof v === "number")
  const mediaUrls: Record<number, string> = {}
  if (photoIds.length > 0) {
    const db = (payload.db as unknown as { pool: { query: (sql: string, params: unknown[]) => Promise<{ rows: { id: number; url: string }[] }> } }).pool
    const result = await db.query(
      "SELECT id, url FROM media WHERE id = ANY($1::int[])",
      [photoIds]
    )
    for (const row of result.rows) {
      if (row.url) mediaUrls[row.id] = row.url
    }
  }

  const siteSettings = await payload.findGlobal({ slug: "site-settings" })
  const alumniWindowMonths = (siteSettings.alumniWindowMonths as number | null | undefined) ?? 12
  const today = new Date()
  const alumniCutoff = new Date(today)
  alumniCutoff.setMonth(alumniCutoff.getMonth() - alumniWindowMonths)

  function isActive(doc: (typeof docs)[number]) {
    const start = doc.startDate ? new Date(doc.startDate as string) : null
    const end = doc.endDate ? new Date(doc.endDate as string) : null
    if (start && start > today) return false
    if (end && end < today) return false
    return true
  }

  function toPerson(doc: (typeof docs)[number]): Person {
    const title = doc.title && doc.title !== "" ? `${doc.title} ` : ""
    const showFull = doc.showFullLastName !== false
    const lastName = showFull
      ? (doc.lastInitial ?? "")
      : `${(doc.lastInitial ?? "").charAt(0)}.`
    const displayName = `${title}${doc.preferredFirstName} ${lastName}`

    const photoId = typeof doc.photo === "number" ? doc.photo : null
    const photoUrl = photoId ? mediaUrls[photoId] : undefined

    return {
      displayName,
      role: doc.role,
      lastInitial: doc.lastInitial ?? "",
      bio: doc.showBio !== false ? ((doc.bio as string | null | undefined) ?? undefined) : undefined,
      email: doc.showEmail === true ? (doc.email ?? undefined) : undefined,
      scholar: doc.showScholar !== false ? (doc.googleScholar ?? undefined) : undefined,
      linkedin: doc.showLinkedin !== false ? (doc.linkedin ?? undefined) : undefined,
      photo: doc.showPhoto !== false ? photoUrl : undefined,
    }
  }

  function sortPeople(list: (typeof docs)) {
    return list.slice().sort((a, b) => {
      const rDiff = (ROLE_PRIORITY[a.role] ?? 99) - (ROLE_PRIORITY[b.role] ?? 99)
      if (rDiff !== 0) return rDiff
      return (a.lastInitial ?? "").localeCompare(b.lastInitial ?? "")
    })
  }

  const people = sortPeople(docs.filter(isActive)).map(toPerson)
  const alumni = sortPeople(
    docs.filter((d) => {
      if (isActive(d) || !d.endDate) return false
      return new Date(d.endDate as string) >= alumniCutoff
    })
  ).map(toPerson)

  let labPhotos: LabPhoto[] = []
  try {
    const { docs: photoDocs } = await payload.find({
      collection: "lab-photos",
      sort: "order",
      limit: 50,
      where: { _status: { equals: "published" } },
    })
    labPhotos = photoDocs
      .filter((d) => d.photo && typeof d.photo === "object")
      .map((d) => {
        const img = d.photo as { url?: string | null; alt?: string | null; width?: number | null; height?: number | null }
        return {
          url: img.url ?? "",
          width: img.width ?? 1300,
          height: img.height ?? 604,
          alt: img.alt ?? `Lab photo ${d.year}`,
          year: d.year,
          caption: (d.caption as string | null) ?? undefined,
        }
      })
  } catch {
    // table not yet migrated — skip
  }

  return (
    <section id="people" className="bg-white px-6 py-12 lg:px-16">
      <div className="mx-auto max-w-7xl">
        <SectionLabel>The Team</SectionLabel>
        <h2 className="mt-4 font-heading text-4xl font-semibold tracking-[-0.02em] text-ink md:text-5xl">
          People
        </h2>
        <p className="mt-4 max-w-2xl font-body text-xl leading-9 text-dark-grey">
          A multidisciplinary team of researchers, engineers, and scientists
          working at the frontier of automated discovery.
        </p>
        <PeopleGrid people={people} alumni={alumni} />
        {labPhotos.length > 0 && <hr className="mt-14 border-ink/10" />}
        <LabPhotosCarousel photos={labPhotos} />
      </div>
    </section>
  )
}
