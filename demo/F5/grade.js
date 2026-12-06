import {rules, evaluateRule} from '../F3/rules.js';
import {findEvidence} from '../F4/evidence.js';

export function grade(fields, extra = [], cleanedText = '', domainComparison = null, latest = cleanedText) {
  const hits = [...extra];
  const needsConfirmation = [];
  const needsConfirmationEn = [];
  for (const rule of rules) {
    const evaluated = evaluateRule(rule, fields, cleanedText, extra, domainComparison, latest);
    if (!evaluated) continue;
    if (evaluated.needsConfirmation) {
      needsConfirmation.push(evaluated.needsConfirmation);
      needsConfirmationEn.push(evaluated.needsConfirmationEn);
      continue;
    }
    const {id, level, reason, reasonEn, action, actionEn, questions, businessReview, evidenceIds, version, effectiveDate} = rule;
    const evidenceList = evidenceIds.map(findEvidence);
    hits.push({id, level, reason, reasonEn, action, actionEn, questions, businessReview, version, effectiveDate, ...evaluated,
      evidence:evidenceList[0], evidenceList});
  }
  hits.sort((a,b)=>Number(b.level==='red')-Number(a.level==='red'));
  const critical = [fields.付款方式, fields.目的国 || fields.目的港, fields.数量, fields.品类, fields.买家身份];
  const completeness = critical.filter(Boolean).length;
  const level = hits.some(hit=>hit.level==='red') ? 'red' :
    hits.length || needsConfirmation.length || !(critical[0] || critical[1]) ? 'yellow' : 'green';
  return {level, completeness, hits, needsConfirmation, needsConfirmationEn};
}


