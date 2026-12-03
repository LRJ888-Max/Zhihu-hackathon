const experts = [
  {name:'Mike外贸说', url:'https://www.zhihu.com/people/miketalks',
    market:'外贸订单谈判与账期', marketEn:'export negotiations and payment terms', rules:['PAY-01']},
];

export function recommend(hits, catalogue=experts, searches={}) {
  const seen = new Set();
  return catalogue.flatMap(expert => {
    const profile = expert.url?.replace(/\/$/,'');
    if (!expert.name?.trim() || !expert.market?.trim() ||
        !/^https:\/\/www\.zhihu\.com\/people\/[\w-]+$/.test(profile) ||
        !Array.isArray(expert.rules) || seen.has(profile)) return [];
    const related = hits.filter(hit=>expert.rules.includes(hit.id));
    if (!related.length) return [];
    seen.add(profile);
    const entries = related.flatMap(hit=>hit.evidenceList ?? (hit.evidence ? [hit.evidence] : []));
    const authoredEvidence = new Set(entries.flatMap(entry=>{
      const answer = entry.kind!=='article' && entry.author===expert.name && entry.url.match(/\/answer\/(\d+)\/?$/);
      return answer ? [answer[1]] : [];
    }));
    const verifiedAnswers = new Set(Array.isArray(expert.answerIds) ? expert.answerIds : []);
    for (const hit of related) {
      for (const entry of searches[hit.id]?.items ?? []) {
        if (entry.kind==='answer' && verifiedAnswers.has(entry.contentId)) authoredEvidence.add(entry.contentId);
      }
    }
    return [{name:expert.name,url:profile,market:expert.market,marketEn:expert.marketEn,
      riskSignal:related[0].signal,evidenceCount:authoredEvidence.size}];
  });
}
