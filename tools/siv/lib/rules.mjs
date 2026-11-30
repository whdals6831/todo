// 엔플론시아 SIV 마스터의 바뀌는 칸 규칙.
// 문서마다 하이라이트(엑셀은 빨간 글씨) 구간을 순서대로 어떤 값으로 바꿀지 적는다.
// 같은 규칙에 마스터 기준 값(master.json)을 넣으면 마스터 글자와 같아야 한다 → 마스터가 바뀌었는지 검사.

export const MISSING = '[확인 필요]'

/* ---------- 날짜·시간 모양 ---------- */
const DOW = ['일', '월', '화', '수', '목', '금', '토']
const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')
export const dash = (d) => (ok(d) ? d : MISSING)
export const dot = (d) => (ok(d) ? d.replace(/-/g, '.') : MISSING)
export const slash = (d) => (ok(d) ? d.replace(/-/g, '/') : MISSING)
export const compact = (d) => (ok(d) ? d.replace(/-/g, '') : MISSING)
export const koDate = (d) => (ok(d) ? `${+d.slice(0, 4)}년 ${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일` : MISSING)
export const koDow = (d) => (ok(d) ? DOW[new Date(d + 'T00:00:00Z').getUTCDay()] : MISSING)
/** 엑셀 날짜 숫자 (1900 날짜 체계) */
export const serial = (d) => (ok(d) ? String(Math.round((Date.parse(d + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000)) : '')
/** "13:30" → "오후 1시 30분", "13:00" → "오후 1시" */
export function koTime(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '')
  if (!m) return MISSING
  const h = +m[1]
  const mi = +m[2]
  const ap = h < 12 ? '오전' : '오후'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${ap} ${h12}시${mi ? ` ${mi}분` : ''}`
}

/* ---------- 값 꺼내기 (없으면 [확인 필요]) ---------- */
const has = (x) => x !== undefined && x !== null && String(x).trim() !== ''
const g = (v, k) => (has(v[k]) ? String(v[k]).trim() : MISSING)
const inv = (v) => (Array.isArray(v.investigators) && v.investigators.length ? v.investigators.join(', ') : MISSING)

/* ---------- 문서 알아보기 ---------- */
/** 파일 이름 → 문서 종류 */
export function docKind(name) {
  const n = name.replace(/^.*[\\/]/, '')
  if (/\.pptx$/i.test(n)) return 'ppt'
  if (/pre-?checklist/i.test(n) && /\.xlsx$/i.test(n)) return 'checklist'
  if (/^00\..*ICF version tracking/i.test(n)) return 'icflog'
  if (/^00\..*Enrollment log/i.test(n)) return 'enroll'
  const m = /^(\d{2})\./.exec(n)
  return m ? { '01': 'ca', '02': 'sda', '03': 'cv', '04': 'ack', '05': 'dlog', '06': 'svr', '07': 'training', '08': 'attendee', '09': 'receipt', '10': 'survey', '11': 'guide' }[m[1]] || null : null
}

/** 서명만 받는 문서: 파일 이름만 바꾼다 */
export const SIGN_ONLY = new Set(['ca', 'ack', 'guide'])

export const DOC_TITLE = {
  icflog: '00 Site Specific ICF version tracking log', enroll: '00 Subject Identification & Enrollment log', ca: '01 Confidentiality Agreement',
  sda: '02 Source Document Agreement', cv: '03 연구자용 이력서', ack: '04 PSMP Plan Acknowledgement Form', dlog: '05 Delegation Log',
  svr: '06 Site Visit Record', training: '07 Training Signature Form', attendee: '08 Attendee List', receipt: '09 Study Material Receipt Form',
  survey: '10 조사기관 설문지', guide: '11 조사담당의를 위한 안내서', ppt: 'SIV PPT', checklist: 'Pre-checklist',
}

const pad3 = (n) => String(n).padStart(3, '0')

/**
 * 문서 종류·부분별 구간 규칙: (v) => [{ field, value }]
 * field 는 바꾼 값 목록에 쓰는 이름. 부분 이름은 zip 안 경로.
 */
export const DOC_RULES = {
  icflog: {
    'word/document.xml': (v) => [
      { field: 'Site No.·기관명', value: `${g(v, 'no')} & ${g(v, 'name')}` },
      { field: 'PI', value: g(v, 'pi') },
      { field: 'ICF Site 버전', value: g(v, 'icfVer') },
      { field: 'ICF Revision Reason', value: g(v, 'icfRevReason') },
    ],
  },
  enroll: {
    /* Subject No. 줄은 enrollRows 가 따로 다룬다 */
    'word/header1.xml': (v) => [
      { field: 'Site No.·기관명', value: `${g(v, 'no')} & ${g(v, 'name')}` },
      { field: 'PI', value: g(v, 'pi') },
    ],
  },
  sda: {
    'word/header1.xml': (v) => [
      { field: 'Site No.·기관명', value: `${g(v, 'no')}. ${g(v, 'name')}` },
      { field: 'PI', value: g(v, 'pi') },
    ],
  },
  cv: {
    'word/document.xml': (v) => [
      { field: 'PI', value: g(v, 'pi') },
      { field: '기관명', value: g(v, 'name') },
      { field: 'PI 연락처1', value: g(v, 'phone1') },
      { field: 'PI 연락처2', value: g(v, 'phone2') },
    ],
  },
  dlog: {
    'word/header1.xml': (v) => [
      { field: 'Site No.·기관명', value: `${g(v, 'no')} & ${g(v, 'name')}` },
      { field: 'PI', value: g(v, 'pi') },
    ],
  },
  svr: {
    'word/document.xml': (v) => [
      { field: 'Site No.·기관명', value: `${g(v, 'no')} & ${g(v, 'name')}` },
      { field: 'PI', value: g(v, 'pi') },
    ],
  },
  training: {
    'word/document.xml': (v) => [
      { field: 'SIV 날짜', value: dot(v.sivDate) },
      { field: 'Location', value: g(v, 'name') },
      { field: 'ICF 이름', value: `Site No.${g(v, 'no')}_V${g(v, 'icfVer')}` },
      { field: 'Slide 이름', value: `${g(v, 'no')}.${g(v, 'name')}` },
      { field: '트레이너 Date', value: dash(v.sivDate) },
      { field: 'PI 서명란', value: g(v, 'pi') },
      { field: '진료과', value: `${g(v, 'dept')} / PI` },
    ],
  },
  attendee: {
    'word/document.xml': (v) => [
      { field: 'Site No.·기관명', value: `${g(v, 'no')} & ${g(v, 'name')}` },
      { field: 'SIV 날짜', value: dash(v.sivDate) },
      { field: 'Venue', value: g(v, 'name') },
    ],
  },
  receipt: {
    'word/document.xml': (v) => [
      { field: 'Site No.·기관명', value: `${g(v, 'no')} & ${g(v, 'name')}` },
      { field: 'PI', value: g(v, 'pi') },
      { field: 'ISF 권수', value: `ISF ${g(v, 'isfVols')}권` },
      { field: 'ICF 이름', value: `No.${g(v, 'no')}_V${g(v, 'icfVer')}` },
      { field: 'ICF 부수', value: `${g(v, 'icfCopies')}부` },
      { field: 'PPT 부수', value: `${g(v, 'pptCopies')}부` },
    ],
  },
  survey: {
    'word/document.xml': (v) => [
      { field: 'SIV 날짜', value: slash(v.sivDate) },
      { field: 'PI', value: g(v, 'pi') },
      { field: '기관명', value: g(v, 'name') },
      { field: '주소', value: g(v, 'address') },
    ],
  },
  ppt: {
    'ppt/slides/slide1.xml': (v) => [
      { field: '기관명(PI)', value: `${g(v, 'name')}(PI ${g(v, 'pi')})` },
      { field: 'SIV 날짜', value: dash(v.sivDate) },
    ],
    'ppt/slides/slide9.xml': (v) => [
      { field: '기관명', value: g(v, 'name') },
      { field: 'PI', value: g(v, 'pi') },
      { field: 'Sub-I', value: g(v, 'subI') },
      { field: '계약일', value: dash(v.contractDate) },
      { field: '계약례', value: `${g(v, 'cases')}례` },
      { field: '대상자 번호 앞자리', value: g(v, 'no') },
    ],
  },
}

/**
 * Pre-checklist 빨간 칸 규칙. whole: 칸 전체가 빨간 글씨, segs: 서식 섞인 칸의 빨간 구간들.
 * date: 엑셀 날짜 숫자 칸
 */
export const CHECKLIST_RULES = {
  C4: { field: 'Site No.·기관명', whole: (v) => `${g(v, 'no')}. ${g(v, 'name')}` },
  D4: { field: 'PI', whole: (v) => g(v, 'pi') },
  G4: { field: 'SIV 날짜', date: (v) => v.sivDate },
  C6: { field: '참석자(연구진)', whole: (v) => inv(v) },
  G13: { field: '방문일시·장소', segs: (v) => [`${koDate(v.sivDate)} ${koTime(v.sivTime)}`, `${g(v, 'name')} PI ${g(v, 'pi')} 진료실`] },
  G15: { field: 'CL 송부일', segs: (v) => [`${dash(v.clDate)} `] },
  G16: { field: '참석자·Main contact', whole: (v) => `${inv(v)} 참여 예정임.\nMain Contact Point: ${g(v, 'mainContact')}` },
  G17: { field: '계약일', segs: (v) => [`${dash(v.contractDate)}${v.contractPlanned === false ? '' : '(P)'}`] },
  G18: { field: 'ICF 버전', segs: (v) => [`${g(v, 'no')}_V${g(v, 'icfVer')}`] },
  G19: { field: 'ICF 버전·ICF 부수·PPT 부수', segs: (v) => [`.${g(v, 'no')}_V${g(v, 'icfVer')}`, g(v, 'icfCopies'), `${g(v, 'pptCopies')}부)`] },
  G21: { field: 'EDC 계정 요청일·활성화일', segs: (v) => [dash(v.edcDate), dash(v.sivDate)] },
}

/** Enrollment log Subject No. (계약례 수만큼, 나머지는 빈칸) */
export const subjectNo = (v, i) => `${g(v, 'no')}-${pad3(i)}`

/* ---------- CL 메일 ---------- */
export const clRules = (v) => [
  { field: '수신인', value: `${g(v, 'name')} ${g(v, 'pi')}` },
  { field: '일시', value: `${koDate(v.sivDate)}(${koDow(v.sivDate)}) ${koTime(v.sivTime)}` },
  { field: '방문장소', value: `${g(v, 'name')} 진료실(${g(v, 'address')})` },
  { field: '참석자 기관명', value: g(v, 'name') },
  { field: '참석자', value: Array.isArray(v.investigators) && v.investigators.length ? v.investigators.join('\n') : MISSING },
]
export const clSubject = (v) => `[한국 MSD_엔플론시아 PMS] Site Initiation Visit Confirmation Letter_${g(v, 'no')}. ${g(v, 'name')}(PI ${g(v, 'pi')})`

/* ---------- 파일 이름 ---------- */
/** 마스터 파일 이름의 기관번호·기관명·PI·날짜를 새 값으로 */
export function renameFile(name, basis, v) {
  let n = name
  const pairs = [
    [`${basis.no}.${basis.name}`, `${v.no}.${v.name}`],
    [`${basis.no}. ${basis.name}`, `${v.no}. ${v.name}`],
    [`PI ${basis.pi}`, `PI ${v.pi}`],
    [basis.name, v.name],
    [dot(basis.sivDate), dot(v.sivDate)],
    [dash(basis.sivDate), dash(v.sivDate)],
    [compact(basis.sivDate), compact(v.sivDate)],
  ]
  for (const [a, b] of pairs) n = n.split(a).join(b)
  return n
}

/* ---------- 값 목록에 보여 줄 이름 ---------- */
export const FIELD_LABEL = {
  no: 'Site No.', name: '기관명', pi: 'PI', sivDate: 'SIV 날짜', sivTime: 'SIV 시간', address: '주소', phone1: 'PI 연락처1', phone2: 'PI 연락처2',
  dept: '진료과', subI: 'Sub-I', contractDate: '계약일', cases: '계약례', icfVer: 'ICF Site 버전', icfRevReason: 'ICF Revision Reason',
  isfVols: 'ISF 권수', icfCopies: 'ICF 부수', pptCopies: 'PPT 부수', investigators: '참석자(연구진)', mainContact: 'Main contact',
  clDate: 'CL 송부일', edcDate: 'EDC 계정 요청일', email: 'PI 메일 주소',
}

/** 비어 있는 값 (채우지 못한 값) */
export function missingFields(v) {
  return Object.keys(FIELD_LABEL).filter((k) => (k === 'investigators' ? !(Array.isArray(v[k]) && v[k].length) : !has(v[k])))
}
