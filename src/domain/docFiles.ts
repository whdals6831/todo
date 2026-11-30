/*
 * Document 탭의 참고 파일: 종류와 그 파일로 채울 수 있는 값.
 * 실제 양식에서 확인한 것만 적는다. 종류는 자동 작업(tools/siv/job.md)이 어디를 볼지 알려 주는 표시이고,
 * 파일에 값이 없으면 채우지 않는다.
 */

export type DocFileKind = 'icf' | 'print' | 'contract' | 'edc' | 'contact' | 'cl' | 'other'

export interface DocFileKindInfo {
  kind: DocFileKind
  label: string
  /** 이 파일로 채울 수 있는 값 (status.json 의 값 이름) */
  fills: readonly string[]
  hint: string
}

export const DOC_FILE_KINDS: readonly DocFileKindInfo[] = [
  { kind: 'icf', label: 'Site ICF', fills: ['ICF Site 버전', 'PI 연락처2'], hint: '머리글의 Site 버전과 담당의사 연락처를 읽어요' },
  { kind: 'print', label: '제작 의뢰서', fills: ['ISF 권수', 'ICF 부수', 'PPT 부수'], hint: 'ISF·ICF·PPT 제작 의뢰 양식. 적혀 있는 권수·부수만 읽어요' },
  { kind: 'contract', label: '계약서', fills: ['계약례', '계약일', 'Sub-I', '주소'], hint: '목표 조사 증례수, 계약일(파일 이름의 날짜 포함), 조사담당자, 기관 주소를 읽어요' },
  { kind: 'edc', label: 'EDC 신청서', fills: ['PI 메일 주소', '계약일', '계약례'], hint: '여러 기관이 있어도 이 기관 줄만 읽어요' },
  { kind: 'contact', label: '연락처 엑셀', fills: ['PI 연락처1', 'PI 연락처2', 'PI 메일 주소', '계약례', 'Sub-I'], hint: '여러 기관이 있어도 이 기관 줄만 읽어요' },
  { kind: 'cl', label: 'CL', fills: ['PI 메일 주소'], hint: 'CL 메일(msg)의 받는 사람에서 PI 메일을 읽어 이력서 전자우편 칸에도 넣어요' },
  { kind: 'other', label: '기타', fills: [], hint: '이력서, 명함 사진, 메일 등. 적혀 있는 값이 있으면 읽어요' },
]

/** 파일 이름으로 종류를 짐작한다 (틀리면 화면에서 바꾼다) */
export function guessFileKind(name: string): DocFileKind {
  const n = name.normalize('NFC')
  if (/confirmation\s*letter|(^|[^a-z])CL([^a-z]|$)/i.test(n)) return 'cl'
  if (/제작\s*의뢰|인쇄\s*의뢰|제작\s*요청|인쇄제작/.test(n)) return 'print'
  if (/계약서|contract/i.test(n)) return 'contract'
  if (/mytrial|사용자\s*등록|EDC/i.test(n)) return 'edc'
  if (/contact\s*information|연락처/i.test(n)) return 'contact'
  /* ASF(승인 서명 양식)는 ICF 본문이 아니다 */
  if (/(^|[^a-z])ICF([^a-z]|$)|동의서/i.test(n) && !/(^|[^a-z])ASF([^a-z]|$)|tracking\s*log/i.test(n)) return 'icf'
  return 'other'
}

/** 자동 작업이 읽을 수 있는 형식인가. 옛 형식(doc·xls·ppt)·한글·zip 은 읽지 못한다 */
export const isReadableFile = (name: string) => /\.(docx|docm|pptx|xlsx|xlsm|msg|pdf|png|jpe?g|txt|csv)$/i.test(name)

export const READABLE_HINT = '워드(docx)·엑셀(xlsx·xlsm)·PPT(pptx)·Outlook 메일(msg)·PDF·사진으로 저장해서 넣어 주세요'

/** 이 종류를 넣으면 채울 수 있는, 아직 비어 있는 값 */
export const fillsMissing = (kind: DocFileKind, missing: readonly string[]) =>
  (DOC_FILE_KINDS.find((x) => x.kind === kind)?.fills || []).filter((f) => missing.includes(f))
