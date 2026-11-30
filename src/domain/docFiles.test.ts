import { describe, expect, it } from 'vitest'
import { fillsMissing, guessFileKind, isReadableFile } from './docFiles.ts'

describe('참고 파일', () => {
  it('파일 이름으로 종류를 짐작한다', () => {
    expect(guessFileKind('엔플론시아 PMS_ICF_V1.0_20Jul2026_Site No.039_V1.0_26Nov2026_039.가나다의원_Draft.docx')).toBe('icf')
    expect(guessFileKind('엔플론시아PMS_ISF 인쇄제작의뢰서_039.가나다의원.docx')).toBe('print')
    /* ICF 를 맡긴 제작 의뢰서는 ICF 본문이 아니다 */
    expect(guessFileKind('엔플론시아PMS_ICF 제작 의뢰서.docx')).toBe('print')
    expect(guessFileKind('엔플론시아PMS_MSD-사용성적조사계약서_039.가나다의원_2026.12.01_Draft.docx')).toBe('contract')
    expect(guessFileKind('myTrial_사용자 등록 신청서_엔플론시아.xlsx')).toBe('edc')
    expect(guessFileKind('00.엔플론시아PMS_Site Contact information_ongoing.xlsm')).toBe('contact')
    expect(guessFileKind('[한국 MSD_엔플론시아 PMS] Site Initiation Visit Confirmation Letter_039. 가나다의원(PI 홍길동).msg')).toBe('cl')
    expect(guessFileKind('039_CL_최종.msg')).toBe('cl')
    /* CL 이 낱말이 아니라 다른 말의 일부면 CL 이 아니다 */
    expect(guessFileKind('Clinic 안내.pdf')).toBe('other')
    expect(guessFileKind('PI 이력서.pdf')).toBe('other')
  })

  it('ASF 와 ICF tracking log 는 Site ICF 가 아니다', () => {
    expect(guessFileKind('엔플론시아 PMS_ICF_ASF_039.가나다의원_Draft.docx')).toBe('other')
    expect(guessFileKind('00.Site Specific ICF version tracking log_V1.0.docx')).toBe('other')
  })

  it('맥에서 만든(자모가 나뉜) 이름도 알아본다', () => {
    expect(guessFileKind('제작의뢰서.docx'.normalize('NFD'))).toBe('print')
  })

  it('읽을 수 있는 형식', () => {
    for (const n of ['a.docx', 'a.XLSX', 'a.xlsm', 'a.pdf', 'a.msg', 'a.JPG']) expect(isReadableFile(n)).toBe(true)
    for (const n of ['a.doc', 'a.xls', 'a.ppt', 'a.hwp', 'a.zip', 'a.eml', 'a']) expect(isReadableFile(n)).toBe(false)
  })

  it('비어 있는 값 중 그 파일로 채울 수 있는 것만', () => {
    expect(fillsMissing('icf', ['PI 연락처2', '계약례'])).toEqual(['PI 연락처2'])
    expect(fillsMissing('other', ['계약례'])).toEqual([])
  })
})
