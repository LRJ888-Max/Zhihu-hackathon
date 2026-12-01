const key = 'kanshan-feedback';
export const feedbackReasons = Object.freeze(['normal_term','wrong_context','insufficient_context','condition_mismatch']);

export function readFeedback() {
  const entries = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(entries)) throw new Error('反馈记录格式不正确');
  return entries;
}

export function recordFeedback(ruleId, reviewId, {reason, ruleVersion} = {}) {
  if (reason !== undefined && !feedbackReasons.includes(reason)) throw new Error('误报原因无效');
  const id = crypto.randomUUID();
  const entries = readFeedback();
  entries.push({id, ruleId, ...(reviewId ? {reviewId} : {}), ...(reason ? {reason} : {}),
    ...(ruleVersion ? {ruleVersion} : {}), time:new Date().toISOString()});
  localStorage.setItem(key, JSON.stringify(entries));
  return id;
}

export function undoFeedback(id) {
  localStorage.setItem(key, JSON.stringify(readFeedback().filter(entry => entry.id !== id)));
}
