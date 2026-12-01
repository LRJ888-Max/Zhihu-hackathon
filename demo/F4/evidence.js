import catalogue from './answers.json' with {type:'json'};

const answerNumbers = new Set();
for (const [id, entry] of Object.entries(catalogue)) {
  const answer = /^https:\/\/www\.zhihu\.com\/(?:question\/\d+\/answer\/|en\/answer\/)(\d+)\/?$/.exec(entry.url);
  if (entry.kind !== 'answer' ||
      !answer || answerNumbers.has(answer[1]) ||
      !entry.title?.trim() || !entry.author?.trim() || !entry.summary?.trim() ||
      !Array.isArray(entry.ruleIds) || !entry.ruleIds.length ||
      !entry.ruleIds.every(ruleId=>typeof ruleId==='string' && ruleId.trim()) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(entry.editedOn) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.verifiedOn) ||
      entry.verification !== 'visible-official-answer' || !['pending','approved'].includes(entry.publication)) {
    throw new Error('证据记录无效：'+id);
  }
  answerNumbers.add(answer[1]);
}

export function findEvidence(id) {
  return Object.hasOwn(catalogue,id) ? catalogue[id] : undefined;
}
