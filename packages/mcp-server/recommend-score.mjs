// Shared by the npm server and the inlined browser/edge builds.
const recommendationStopwords = new Set([
  "about", "after", "also", "and", "are", "can", "for", "from", "have", "into",
  "make", "need", "needs", "that", "the", "this", "with", "film", "films",
  "video", "videos", "using", "want", "will", "your",
]);

export const wordsFor = (value) => [...new Set(
  (String(value ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((word) => word.length > 2 && !recommendationStopwords.has(word))
)];

export function scoreRecommendations(recommendations, brief, hostedOnly = false) {
  const words = wordsFor(brief);
  return recommendations
    .map((r) => hostedOnly ? {
      ...r,
      primary: (r.primary ?? []).filter((p) => p.server?.remote),
      fallback_servers: (r.fallback_servers ?? []).filter((s) => s.remote),
    } : r)
    .filter((r) => r.primary?.length)
    .map((r) => {
      const tags = new Set(wordsFor((r.tags ?? []).join(" ")));
      const strong = new Set(wordsFor([
        r.title, r.summary, r.best_for, ...(r.tags ?? []),
        ...(r.primary ?? []).map((p) => `${p.role} ${p.why} ${p.server?.slug} ${p.server?.name} ${p.server?.tagline}`),
      ].join(" ")));
      const fallback = new Set(wordsFor((r.fallback_servers ?? [])
        .map((s) => `${s.slug} ${s.name} ${s.tagline}`).join(" ")));
      // Floor: at least one exact, non-stopword token match in route terms/tags
      // or server details.
      const score = words.reduce((n, word) => n
        + (tags.has(word) ? 4 : 0)
        + (strong.has(word) ? (word.length > 4 ? 3 : 2) : fallback.has(word) ? 1 : 0), 0);
      return { ...r, _score: score };
    })
    .filter((r) => r._score > 0)
    .sort((a, b) => b._score - a._score || a.title.localeCompare(b.title));
}
