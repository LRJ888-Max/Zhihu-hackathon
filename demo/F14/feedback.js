const key = 'kanshan-feedback';

export function readFeedback() {
  const entries = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(entries)) throw new Error('反馈记录格式不正确');
  return entries;
}

export function recordFeedback(ruleId, reviewId) {
  const id = crypto.randomUUID();
  const entries = readFeedback();
  entries.push({id, ruleId, ...(reviewId ? {reviewId} : {}), time:new Date().toISOString()});
  localStorage.setItem(key, JSON.stringify(entries));
  return id;
}

export function undoFeedback(id) {
  localStorage.setItem(key, JSON.stringify(readFeedback().filter(entry => entry.id !== id)));
}
