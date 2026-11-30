// 기관 이름 다루기 (앱의 src/domain/docs.ts 와 같은 약속)

/** 윈도우 폴더 이름으로 쓸 수 없는 글자를 바꾼다 */
export const siteFolderName = (site) =>
  String(site)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')

/** "039. ○○의원(PI 홍길동)" → "039" */
export const siteNo = (site) => (/^\s*(\d{2,4})\s*[.)]/.exec(site || '') || [])[1] || ''

const core = (x) =>
  String(x || '')
    .replace(/^\s*\d{2,4}\s*[.)]?\s*/, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, '')
    .replace(/의원$|병원$/, '')

/** 같은 기관인가: 번호가 둘 다 있으면 번호로, 아니면 기관 이름으로 */
export function sameSite(a, b) {
  const na = siteNo(a)
  const nb = siteNo(b)
  if (na && nb) return na === nb
  const ca = core(a)
  const cb = core(b)
  return !!ca && !!cb && (ca.includes(cb) || cb.includes(ca))
}

/** To Do 의 기관 칸 "039. 가나다의원(PI 홍길동)" → { no, name, pi } (없는 것은 "") */
export function parseSite(site) {
  const s = String(site || '').trim()
  const m = /^\s*(\d{2,4})\s*\.\s*(.*?)\s*(?:\(\s*PI\s*([^)]*?)\s*(?:원장님)?\s*\))?\s*$/.exec(s)
  if (m) return { no: m[1], name: m[2].trim(), pi: (m[3] || '').trim() }
  const p = /^(.*?)\s*\(\s*PI\s*([^)]*?)\s*\)\s*$/.exec(s)
  return p ? { no: '', name: p[1].trim(), pi: p[2].trim() } : { no: '', name: s, pi: '' }
}

/** 일정 메모의 "주소:" 줄 (없으면 "") — 괄호 속 길 안내는 뺀다 */
export function memoAddress(memo) {
  const m = /(?:^|\n)\s*\*?\s*주소\s*[:：]?\s*([^\n]+)/.exec(String(memo || ''))
  return m ? m[1].replace(/\s*\([^)]*(?:도보|역|분)[^)]*\)\s*/g, ' ').replace(/\s*·.*$/, '').trim() : ''
}
