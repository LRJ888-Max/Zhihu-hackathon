const experts = [];

export function recommend(hits, catalogue=experts) {
  const seen = new Set();
  return catalogue.flatMap(expert => {
    const profile = expert.url?.replace(/\/$/,'');
    if (!expert.consent?.confirmedOn || !expert.consent?.reference ||
        !expert.name?.trim() || !expert.market?.trim() ||
        !/^https:\/\/www\.zhihu\.com\/people\/[\w-]+$/.test(profile) ||
        !Array.isArray(expert.rules) || seen.has(profile)) return [];
    const related = hits.filter(hit=>expert.rules.includes(hit.id));
    if (!related.length) return [];
    seen.add(profile);
    const entries = related.flatMap(hit=>hit.evidenceList ?? (hit.evidence ? [hit.evidence] : []));
    const authoredEvidence = new Set(entries.filter(entry=>entry.kind!=='article' && entry.author===expert.name).map(entry=>entry.url));
    return [{name:expert.name,url:profile,market:expert.market,marketEn:expert.marketEn,
      evidenceCount:authoredEvidence.size}];
  });
}
