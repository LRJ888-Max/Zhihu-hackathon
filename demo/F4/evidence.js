import catalogue from './answers.json' with {type:'json'};

const sourceIds = new Set();
for (const [id, entry] of Object.entries(catalogue)) {
  const isAnswer = entry.kind === 'answer';
  const answer = isAnswer && /^https:\/\/www\.zhihu\.com\/(?:question\/\d+\/answer\/|en\/answer\/)(\d+)\/?$/.exec(entry.url);
  const article = entry.kind === 'article' && /^https:\/\/www\.zhihu\.com\/en\/article\/(\d+)\/?$/.exec(entry.url);
  const sourceId = entry.kind+':'+(answer || article)?.[1];
  const validSource = (answer && entry.verification === 'visible-official-answer' && entry.summary?.trim()) ||
    (article && entry.verification === 'indexed-official-article');
  if (!validSource || sourceIds.has(sourceId) ||
      !entry.title?.trim() || !entry.author?.trim() ||
      (entry.quoteZh !== undefined && (!isAnswer || typeof entry.quoteZh !== 'string' ||
        !entry.quoteZh.trim() || Array.from(entry.quoteZh).length > 150)) ||
      (entry.officialUrl !== undefined && !/^https:\/\/[\w.-]+(?:\/[^\s]*)?$/.test(entry.officialUrl)) ||
      !Array.isArray(entry.ruleIds) || !entry.ruleIds.length ||
      !entry.ruleIds.every(ruleId=>typeof ruleId==='string' && ruleId.trim()) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(entry.editedOn) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.verifiedOn) ||
      !['pending','approved'].includes(entry.publication)) {
    throw new Error('证据记录无效：'+id);
  }
  sourceIds.add(sourceId);
}

export function findEvidence(id) {
  return Object.hasOwn(catalogue,id) ? catalogue[id] : undefined;
}

export function recommendedReading(hits, limit = 4) {
  const readings = new Map();
  for (const hit of hits) {
    const entry = hit.evidenceList?.find(item=>!readings.has(item.url));
    if (entry) readings.set(entry.url,{entry,hit});
    if (readings.size===limit) break;
  }
  if (readings.size<limit) {
    for (const hit of hits) {
      for (const entry of hit.evidenceList ?? []) {
        if (!readings.has(entry.url)) readings.set(entry.url,{entry,hit});
        if (readings.size===limit) return [...readings.values()];
      }
    }
  }
  return [...readings.values()];
}
