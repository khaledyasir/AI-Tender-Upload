// A date written as ISO, y/m/d, day-first d/m/y or with Arabic digits -> 'YYYY-MM-DD', or '' when unreadable.
export const toIsoDay = (v) => {
  const n = String(v || '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const p = (x) => x.padStart(2, '0');
  let m = n.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${p(m[2])}-${p(m[3])}`;
  m = n.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  return m ? `${m[3]}-${p(m[2])}-${p(m[1])}` : '';
};
