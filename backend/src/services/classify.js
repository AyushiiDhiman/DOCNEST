// Rule-based document classifier. This is the baseline: any ML model must
// beat it on a held-out test set before it earns its place.
export const DOC_TYPES = {
  marksheet: { label: 'Marksheet or grade card', category: 'Academic', rules: [['marksheet', 4], ['mark sheet', 4], ['grade card', 4], ['statement of marks', 4], ['statement of grades', 4], ['marks obtained', 2], ['sgpa', 2], ['cgpa', 2], ['semester', 1], ['roll no', 1], ['enrolment no', 1]] },
  degree_certificate: { label: 'Degree or diploma certificate', category: 'Academic', rules: [['conferred', 3], ['degree of', 3], ['bachelor of', 2], ['master of', 2], ['convocation', 2], ['diploma', 2], ['provisional certificate', 3]] },
  transfer_certificate: { label: 'Transfer or leaving certificate', category: 'Academic', rules: [['transfer certificate', 5], ['school leaving', 4], ['migration certificate', 5], ['character certificate', 3]] },
  bonafide: { label: 'Bonafide certificate', category: 'Academic', rules: [['bonafide', 5], ['bona fide', 5], ['is a bonafide student', 5], ['studying in', 1]] },
  income_certificate: { label: 'Income certificate', category: 'Certificates', rules: [['income certificate', 5], ['annual income', 3], ['income of the family', 3], ['tehsildar', 2], ['revenue', 1]] },
  category_certificate: { label: 'Category or caste certificate', category: 'Certificates', rules: [['caste certificate', 5], ['category certificate', 5], ['scheduled caste', 3], ['scheduled tribe', 3], ['other backward', 3], ['non-creamy', 3], ['obc', 2]] },
  domicile_certificate: { label: 'Domicile or residence certificate', category: 'Certificates', rules: [['domicile', 5], ['residence certificate', 4], ['resident certificate', 4], ['permanent resident', 2]] },
  identity_proof: { label: 'Identity proof', category: 'Identity', rules: [['permanent account number', 4], ['driving licence', 4], ['driving license', 4], ['aadhaar', 3], ['passport', 3], ['election commission', 3], ['identity card', 3], ['voter', 2], ['id card', 2]] },
  bank_passbook: { label: 'Bank passbook or statement', category: 'Finance', rules: [['passbook', 4], ['ifsc', 3], ['account number', 2], ['branch', 1], ['bank', 1]] },
  resume: { label: 'Resume or CV', category: 'Career', rules: [['curriculum vitae', 5], ['resume', 4], ['skills', 2], ['projects', 2], ['objective', 1], ['education', 1], ['experience', 1]] },
  offer_letter: { label: 'Offer letter', category: 'Career', rules: [['offer letter', 5], ['pleased to offer', 4], ['joining date', 3], ['stipend', 2], ['ctc', 2]] },
  photo: { label: 'Photograph', category: 'Photos and signature', rules: [] },
  signature: { label: 'Signature', category: 'Photos and signature', rules: [] },
  other: { label: 'Other', category: 'Uncategorised', rules: [] },
};

const THRESHOLD = 3; // minimum rule score to accept a type
const meta = (t) => ({ label: DOC_TYPES[t].label, category: DOC_TYPES[t].category });

export function classify({ text = '', filename = '' }) {
  const hay = `${filename.replace(/[_\-.]+/g, ' ')} ${text}`.toLowerCase().replace(/\s+/g, ' ');
  let best = { type: 'other', score: 0, matched: [] };
  for (const [type, def] of Object.entries(DOC_TYPES)) {
    const matched = def.rules.filter(([kw]) => hay.includes(kw));
    const score = matched.reduce((s, [, w]) => s + w, 0);
    if (score > best.score) best = { type, score, matched: matched.map(([kw]) => kw) };
  }
  if (best.score < THRESHOLD) return { docType: 'other', ...meta('other'), confidence: 0, matched: [] };
  return { docType: best.type, ...meta(best.type), confidence: Math.min(1, best.score / 8), matched: best.matched };
}
