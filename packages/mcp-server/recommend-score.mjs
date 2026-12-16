// Shared by the npm server and the inlined browser/edge builds.
// Fold Latin accents while keeping other scripts and their combining marks intact.
export const foldSearchText = (value) => String(value ?? "").normalize("NFKD").toLowerCase()
  .replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC")
  .replace(/([a-z0-9])(?=\p{Script=Han})|(\p{Script=Han})(?=[a-z0-9])/gu, "$1$2 ");

// Translate only whole search phrases. The public tag vocabulary stays stable.
const searchPhrases = new Map(Object.entries({
  captioning: ["legenda", "legendas", "legendagem", "subtítulo", "subtítulos", "字幕", "自动字幕"],
  dubbing: ["dublagem", "dublar", "doblaje", "配音", "视频配音"],
  "video-editing": ["edição de vídeo", "edição de vídeos", "editar vídeo", "editar vídeos", "edición de vídeo", "edición de vídeos", "视频编辑", "视频剪辑", "剪辑"],
  "text-to-video": ["geração de vídeo", "geração de vídeos", "gerar vídeo", "gerar vídeos", "generación de vídeo", "generar vídeo", "视频生成", "生成视频", "文生视频"],
  transcription: ["transcrição", "transcrever", "transcripción", "fala para texto", "voz para texto", "voz a texto", "转录", "语音转文字", "语音转文本"],
  tts: ["texto para fala", "texto para voz", "síntese de voz", "texto a voz", "síntesis de voz", "语音合成", "文字转语音", "文本转语音"],
}).flatMap(([tag, terms]) => terms.map((term) => [foldSearchText(term), tag])));
const searchPhraseLength = Math.max(...Array.from(searchPhrases.keys(), (p) => p.split(" ").length));

export function searchQuery(value) {
  const text = foldSearchText(value);
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
  if (!words.length) return "";
  const result = [];
  let translated = false;
  for (let i = 0; i < words.length;) {
    let end = Math.min(i + searchPhraseLength, words.length);
    let tag;
    for (; end > i; end--) {
      tag = searchPhrases.get(words.slice(i, end).join(" "));
      if (tag) { translated = true; break; }
    }
    result.push(tag ?? words[i]);
    i = tag ? end : i + 1;
  }
  return translated ? result.join(" ") : text;
}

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
