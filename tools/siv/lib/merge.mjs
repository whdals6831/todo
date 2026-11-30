// 워드 여러 개를 모양 그대로 하나로 합친다 (검토용 통합 워드).
// Word 로 붙여 넣으면 첫 문서의 스타일이 모두를 덮어써 모양이 바뀌므로, 문서마다 스타일·번호·머리글에
// 다른 이름을 붙여 따로 유지한다. 문서별 기본 글꼴·문단 간격(docDefaults)은 그 문서의 스타일 안으로 옮긴다.
import { readZip, writeZip } from './zip.mjs'
import { childSpans } from './ooxml.mjs'

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
const attr = (x, n) => (x.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1]

/** 테마 글꼴 → 실제 글꼴 이름 */
function themeFonts(theme) {
  const get = (kind) => {
    const f = (theme?.match(new RegExp(`<a:${kind}Font>[\\s\\S]*?</a:${kind}Font>`)) || [''])[0]
    const face = (t) => (f.match(new RegExp(`<a:${t} typeface="([^"]*)"`)) || [])[1] || ''
    return { latin: face('latin'), ea: face('ea') || (f.match(/<a:font script="Hang" typeface="([^"]*)"/) || [])[1] || '', cs: face('cs') || 'Times New Roman' }
  }
  const fonts = { major: get('major'), minor: get('minor') }
  return (v) => {
    const f = v.startsWith('major') ? fonts.major : fonts.minor
    return /EastAsia$/.test(v) ? f.ea : /Bidi$/.test(v) ? f.cs : f.latin
  }
}

function resolveThemeFonts(xml, font) {
  return xml.replace(/<w:rFonts\b[^>]*\/>/g, (tag) => {
    for (const [themeAttr, plain] of [['asciiTheme', 'ascii'], ['hAnsiTheme', 'hAnsi'], ['eastAsiaTheme', 'eastAsia'], ['cstheme', 'cs']]) {
      const v = attr(tag, 'w:' + themeAttr)
      if (!v) continue
      const face = font(v)
      tag = tag.replace(new RegExp(`\\s+w:${themeAttr}="[^"]*"`), '')
      if (face) tag = tag.replace(new RegExp(`\\s+w:${plain}="[^"]*"`), '').replace('<w:rFonts', `<w:rFonts w:${plain}="${face}"`)
    }
    return tag
  })
}

/* 스키마가 정한 순서 (pPr·rPr 의 자식은 순서가 맞아야 Word 가 연다) */
const P_ORDER = 'pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange'.split(' ')
const R_ORDER = 'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath'.split(' ')

/** 기본값(base) 위에 own 을 얹는다. 같은 태그는 속성 단위로 own 이 이긴다 */
function overlay(base, own, order) {
  const map = new Map()
  for (const src of [base, own])
    for (const [tag, s, e] of childSpans(src)) {
      const x = src.slice(s, e)
      const prev = map.get(tag)
      if (prev && /^<[^>]*\/>$/.test(prev) && /^<[^>]*\/>$/.test(x) && /rFonts|spacing|ind$|lang/.test(tag)) {
        const at = new Map()
        for (const y of [prev, x]) for (const m of y.matchAll(/([\w:]+)="([^"]*)"/g)) at.set(m[1], m[2])
        map.set(tag, `<${tag} ${[...at].map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
      } else map.set(tag, x)
    }
  const pos = (t) => {
    const i = order.indexOf(t.replace('w:', ''))
    return i < 0 ? 999 : i
  }
  return [...map].sort((a, b) => pos(a[0]) - pos(b[0])).map(([, x]) => x).join('')
}

const innerOf = (xml, tag) => (xml.match(new RegExp(`<w:${tag}>([\\s\\S]*?)</w:${tag}>`)) || [])[1] || ''

/** 스타일 바로 아래의 pPr·rPr 에 기본값을 깐다 (표 스타일의 조건부 서식 안은 건드리지 않는다) */
function withDefaults(style, dp, dr) {
  const open = style.match(/^<w:style\b[^>]*>/)[0]
  const body = style.slice(open.length, -'</w:style>'.length)
  let head = ''
  let tail = ''
  let p = ''
  let r = ''
  for (const [tag, s, e] of childSpans(body)) {
    const x = body.slice(s, e)
    if (tag === 'w:pPr') p = x.replace(/^<w:pPr\/>$|^<w:pPr>|<\/w:pPr>$/g, '')
    else if (tag === 'w:rPr') r = x.replace(/^<w:rPr\/>$|^<w:rPr>|<\/w:rPr>$/g, '')
    else if (/^w:(tblPr|trPr|tcPr|tblStylePr)$/.test(tag)) tail += x
    else head += x
  }
  const pp = overlay(dp, p, P_ORDER)
  const rr = overlay(dr, r, R_ORDER)
  return open + head + (pp ? `<w:pPr>${pp}</w:pPr>` : '') + (rr ? `<w:rPr>${rr}</w:rPr>` : '') + tail + '</w:style>'
}

/** 문단·표·글자의 스타일 이름을 문서별 이름으로. 스타일을 적지 않은 문단·표에는 그 문서의 기본 스타일을 적는다 */
function restyle(xml, pre, def, splitTable) {
  let depth = 0
  return xml
    .replace(/<w:tbl>|<\/w:tbl>|<w:tblPr>(?!<w:tblStyle\b)|<w:p(?=[\s>/])(?:"[^"]*"|[^">])*>(?:<w:pPr\/>|<w:pPr>(?:<w:pStyle w:val="[^"]*"\/>)?)?/g, (m) => {
      if (m === '<w:tbl>') depth++
      else if (m === '</w:tbl>') depth--
      else if (m === '<w:tblPr>') return def.table ? `<w:tblPr><w:tblStyle w:val="${def.table}"/>` : m
      else {
        const sty = attr((m.match(/<w:pStyle[^>]*>/) || [''])[0], 'w:val') || def.para
        if (!sty) return m
        const id = sty + (splitTable && depth > 0 ? '_T' : '')
        const open = m.match(/^<w:p(?:"[^"]*"|[^">])*>/)[0]
        const pst = `<w:pStyle w:val="${id}"/>`
        if (open.endsWith('/>')) return open.replace(/\s*\/>$/, '>') + `<w:pPr>${pst}</w:pPr></w:p>`
        const rest = m.slice(open.length)
        return open + (!rest || rest === '<w:pPr/>' ? `<w:pPr>${pst}</w:pPr>` : `<w:pPr>${pst}`)
      }
      return m
    })
    .replace(/<w:(pStyle|rStyle|tblStyle) w:val="([^"]*)"\/>/g, (_, t, v) => `<w:${t} w:val="${pre}${v}"/>`)
    .replace(/<w:bookmark(?:Start|End)\b[^>]*\/>/g, '')
    .replace(/\sw14:(?:paraId|textId)="[^"]*"/g, '')
}

/** docs: Buffer 목록 → 합친 docx Buffer */
export function mergeDocx(docs) {
  const out = new Map(readZip(docs[0]).all())
  for (const n of [...out.keys()]) if (/^word\/(header|footer)\d*\.xml$|^word\/_rels\/(header|footer)|^word\/media\//.test(n)) out.delete(n)
  const ns = new Map()
  const ignorable = new Set()
  const bodies = []
  const styles = []
  const abstracts = []
  const nums = []
  const bullets = []
  const numRels = []
  let bulBase = 0
  const rels = []
  const overrides = []
  const exts = new Map()
  let rid = 1000
  let numBase = 0
  let absBase = 0
  let latent = ''

  docs.forEach((buf, d) => {
    const z = readZip(buf)
    const pre = `D${d}_`
    const font = themeFonts(z.text([...z.names].find((n) => /^word\/theme\/theme\d*\.xml$/.test(n)) || ''))
    const docXml = z.text('word/document.xml')
    const rootTag = docXml.match(/<w:document\b[^>]*>/)[0]
    for (const m of rootTag.matchAll(/xmlns:(\w+)="([^"]*)"/g)) ns.set(m[1], m[2])
    for (const p of (attr(rootTag, 'mc:Ignorable') || '').split(/\s+/).filter(Boolean)) ignorable.add(p)

    /* ---- 스타일 ---- */
    const sx = resolveThemeFonts(z.text('word/styles.xml'), font)
    latent ||= (sx.match(/<w:latentStyles\b[\s\S]*?<\/w:latentStyles>/) || [''])[0]
    const dd = (sx.match(/<w:docDefaults>[\s\S]*?<\/w:docDefaults>/) || [''])[0]
    const dr = innerOf(innerOf(dd, 'rPrDefault'), 'rPr')
    const dp = innerOf(innerOf(dd, 'pPrDefault'), 'pPr')
    const all = sx.match(/<w:style\b[\s\S]*?<\/w:style>/g) || []
    const defOf = (type) => attr((all.find((s) => attr(s, 'w:type') === type && /^<w:style[^>]*w:default="1"/.test(s)) || '').split('>')[0], 'w:styleId') || ''
    const def = { para: defOf('paragraph'), table: defOf('table') }
    /* 표 안에서는 표 스타일이 기본 문단 간격을 이기므로, 기본 간격이 있는 문서는 표 안용 스타일(_T)을 따로 둔다 */
    const split = !!dp
    for (const s0 of all) {
      const type = attr(s0, 'w:type')
      const root = !/<w:basedOn\b/.test(s0)
      const rename = (s, suffix) =>
        s
          .replace(/^<w:style\b[^>]*>/, (o) => o.replace(/\sw:(?:default|customStyle)="[^"]*"/g, '').replace(/w:styleId="([^"]*)"/, (_, id) => `w:customStyle="1" w:styleId="${pre}${id}${suffix}"`))
          .replace(/<w:name w:val="([^"]*)"\/>/, (_, n) => `<w:name w:val="${pre}${n}${suffix}"/>`)
          .replace(/<w:aliases\b[^>]*\/>/g, '')
          .replace(/<w:(basedOn|next) w:val="([^"]*)"\/>/g, (_, t, v) => `<w:${t} w:val="${pre}${v}${suffix}"/>`)
          .replace(/<w:link w:val="([^"]*)"\/>/g, (_, v) => (suffix ? '' : `<w:link w:val="${pre}${v}"/>`))
      if (type === 'paragraph') {
        styles.push(rename(root ? withDefaults(s0, dp, dr) : s0, ''))
        if (split) styles.push(rename(root ? withDefaults(s0, '', dr) : s0, '_T'))
      } else if (type === 'table') styles.push(rename(root && dp ? withDefaults(s0, dp, '') : s0, ''))
      else styles.push(rename(s0, ''))
    }

    const addMedia = (target) => {
      const base = target.replace(/^.*\//, '')
      const ext = base.replace(/^.*\./, '').toLowerCase()
      const ct = (z.text('[Content_Types].xml').match(new RegExp(`<Default\\b[^>]*Extension="${ext}"[^>]*>`, 'i')) || [''])[0]
      exts.set(ext, attr(ct, 'ContentType') || `image/${ext === 'jpg' ? 'jpeg' : ext}`)
      out.set(`word/media/${pre}${base}`, z.get(`word/${target.replace(/^\/?word\//, '')}`))
      return `media/${pre}${base}`
    }

    /* ---- 번호 매기기 ---- */
    const nx = z.text('word/numbering.xml')
    let maxNum = 0
    let maxAbs = -1
    let maxBul = -1
    if (nx) {
      /* 그림 글머리표: 그림과 연결 번호를 문서별로 새로 붙인다 */
      const nmap = new Map()
      for (const [r] of (z.text('word/_rels/numbering.xml.rels') || '').matchAll(/<Relationship\b[^>]*\/>/g)) {
        if (!/\/image"/.test(r)) throw new Error('번호 매기기에 합칠 수 없는 연결이 있습니다')
        const id = 'rIdN' + rid++
        nmap.set(attr(r, 'Id'), id)
        numRels.push('<Relationship Id="' + id + '" Type="' + REL + '/image" Target="' + addMedia(attr(r, 'Target')) + '"/>')
      }
      for (const p of nx.match(/<w:numPicBullet\b[\s\S]*?<\/w:numPicBullet>/g) || []) {
        const id = +attr(p, 'w:numPicBulletId')
        maxBul = Math.max(maxBul, id)
        bullets.push(
          p
            .replace(/w:numPicBulletId="\d+"/, 'w:numPicBulletId="' + (bulBase + id) + '"')
            .replace(/\br:(id|embed|link|pict)="([^"]*)"/g, (m, k, v) => (nmap.has(v) ? 'r:' + k + '="' + nmap.get(v) + '"' : m)),
        )
      }
      for (const m of nx.match(/<w:numbering\b[^>]*>/)[0].matchAll(/xmlns:(\w+)="([^"]*)"/g)) ns.set(m[1], m[2])
      const bb = bulBase
      for (const a of nx.match(/<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g) || []) {
        const id = +attr(a, 'w:abstractNumId')
        maxAbs = Math.max(maxAbs, id)
        abstracts.push(
          resolveThemeFonts(a, font)
            .replace(/<w:lvlPicBulletId w:val="(\d+)"\/>/g, (_, v) => '<w:lvlPicBulletId w:val="' + (bb + +v) + '"/>')
            .replace(/w:abstractNumId="\d+"/, `w:abstractNumId="${absBase + id}"`)
            .replace(/<w:nsid w:val="[^"]*"\/>/, `<w:nsid w:val="${(0x10000000 + (absBase + id) * 7919).toString(16).toUpperCase()}"/>`)
            .replace(/<w:(pStyle|styleLink|numStyleLink) w:val="([^"]*)"\/>/g, (_, t, v) => `<w:${t} w:val="${pre}${v}"/>`),
        )
      }
      for (const n of nx.match(/<w:num\s[\s\S]*?<\/w:num>/g) || []) {
        const id = +attr(n, 'w:numId')
        maxNum = Math.max(maxNum, id)
        nums.push(n.replace(/w:numId="\d+"/, `w:numId="${numBase + id}"`).replace(/<w:abstractNumId w:val="(\d+)"\/>/, (_, v) => `<w:abstractNumId w:val="${absBase + +v}"/>`))
      }
    }
    const nb = numBase
    const renum = (x) => x.replace(/<w:numId w:val="(\d+)"\/>/g, (_, v) => `<w:numId w:val="${+v === 0 ? 0 : nb + +v}"/>`)
    for (let i = styles.length - 1; i >= 0 && styles[i].includes(`w:styleId="${pre}`); i--) styles[i] = renum(styles[i])
    const fix = (x) => renum(restyle(resolveThemeFonts(x, font), pre, def, split))

    /* ---- 머리글·바닥글·그림 ---- */
    const idMap = new Map()
    for (const [r] of z.text('word/_rels/document.xml.rels').matchAll(/<Relationship\b[^>]*\/>/g)) {
      const type = attr(r, 'Type').replace(/^.*\//, '')
      const target = attr(r, 'Target')
      const id = `rIdM${rid++}`
      if (type === 'header' || type === 'footer') {
        const name = pre + target.replace(/^.*\//, '')
        const part = 'word/' + target.replace(/^\/?word\//, '')
        /* 쪽수 표시는 합친 전체가 아니라 그 문서의 쪽수로 */
        out.set('word/' + name, Buffer.from(fix(z.text(part)).replace(/NUMPAGES/g, 'SECTIONPAGES'), 'utf8'))
        const prel = z.text(part.replace(/([^/]+)$/, '_rels/$1.rels'))
        if (prel)
          out.set(`word/_rels/${name}.rels`, Buffer.from(prel.replace(/<Relationship\b[^>]*\/>/g, (x) => (/\/image"/.test(x) && !/TargetMode="External"/.test(x) ? x.replace(/Target="([^"]*)"/, (_, t) => `Target="${addMedia(t)}"`) : x)), 'utf8'))
        overrides.push(`<Override PartName="/word/${name}" ContentType="${CT}${type}+xml"/>`)
        rels.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${name}"/>`)
      } else if (type === 'image') rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="${addMedia(target)}"/>`)
      else if (type === 'hyperlink') rels.push(r.replace(/Id="[^"]*"/, `Id="${id}"`))
      else continue
      idMap.set(attr(r, 'Id'), id)
    }

    /* ---- 본문 ---- */
    let body = docXml.slice(docXml.indexOf('<w:body>') + 8, docXml.lastIndexOf('</w:body>'))
    body = fix(body).replace(/\br:(id|embed|link|pict)="([^"]*)"/g, (m, k, v) => {
      if (!idMap.has(v)) throw new Error('합칠 수 없는 연결이 있습니다: ' + m)
      return `r:${k}="${idMap.get(v)}"`
    })
    /* 첫 구역: 새 쪽에서 1쪽부터 시작하고, 없는 머리글·바닥글은 빈 것으로 (앞 문서 것을 물려받지 않게) */
    let first = true
    body = body.replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, (s) => {
      if (!first) return s
      first = false
      const open = s.match(/^<w:sectPr\b[^>]*>/)[0]
      let refs = (s.match(/<w:(?:header|footer)Reference\b[^>]*\/>/g) || []).join('')
      for (const kind of ['header', 'footer'])
        for (const t of ['default', 'first', 'even'])
          if (!new RegExp(`<w:${kind}Reference\\b[^>]*w:type="${t}"`).test(refs)) refs += `<w:${kind}Reference w:type="${t}" r:id="rIdEmpty${kind}"/>`
      let rest = s.slice(open.length).replace(/<w:(?:header|footer)Reference\b[^>]*\/>/g, '').replace(/<w:type w:val="[^"]*"\/>/, '')
      rest = /<w:pgNumType\b/.test(rest)
        ? rest.replace(/<w:pgNumType\b[^>]*\/>/, (p) => (/w:start=/.test(p) ? p : p.replace('/>', ' w:start="1"/>')))
        : rest.replace(/(?=<w:(?:cols|formProt|vAlign|noEndnote|titlePg|textDirection|bidi|rtlGutter|docGrid|printerSettings)\b|<\/w:sectPr>)/, '<w:pgNumType w:start="1"/>')
      return open + refs + rest
    })
    if (d < docs.length - 1) {
      /* 마지막 구역 설정을 마지막 문단 안으로 (빈 문단을 더하면 쪽이 늘어날 수 있다) */
      const kids = childSpans(body)
      const sect = kids.at(-1)
      const lastP = kids.at(-2)
      if (sect?.[0] !== 'w:sectPr') throw new Error('문서 끝의 구역 설정을 찾지 못했습니다')
      const sx2 = body.slice(sect[1], sect[2])
      if (lastP?.[0] === 'w:p' && !body.slice(lastP[1], lastP[2]).includes('<w:sectPr')) {
        const p = body.slice(lastP[1], lastP[2])
        const [, ps, pe] = childSpans(p.slice(p.indexOf('>') + 1, p.lastIndexOf('</w:p>'))).find(([t]) => t === 'w:pPr')
        const off = p.indexOf('>') + 1
        const ppr = p.slice(off + ps, off + pe)
        const chg = ppr.indexOf('<w:pPrChange')
        const at = chg >= 0 ? chg : ppr.lastIndexOf('</w:pPr>')
        body = body.slice(0, lastP[1]) + p.slice(0, off + ps) + ppr.slice(0, at) + sx2 + ppr.slice(at) + p.slice(off + pe) + body.slice(lastP[2], sect[1])
      } else body = body.slice(0, sect[1]) + `<w:p><w:pPr>${sx2}</w:pPr></w:p>`
    }
    bodies.push(body)
    numBase += maxNum + 1
    absBase += maxAbs + 1
    bulBase += maxBul + 1
  })

  /* ---- 하나로 ---- */
  const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const nsAttr = [...ns].map(([k, v]) => `xmlns:${k}="${v}"`).join(' ')
  const root = (tag) => `<w:${tag} ${nsAttr} mc:Ignorable="${[...ignorable].join(' ')}">`
  const put = (n, s) => out.set(n, Buffer.from(s, 'utf8'))
  put('word/document.xml', xmlHead + root('document') + '<w:body>' + bodies.join('') + '</w:body></w:document>')
  const baseTable = '<w:style w:type="table" w:default="1" w:styleId="MergedTable"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
  const basePara = '<w:style w:type="paragraph" w:default="1" w:styleId="MergedNormal"><w:name w:val="Normal"/></w:style>'
  put('word/styles.xml', xmlHead + root('styles') + '<w:docDefaults><w:rPrDefault/><w:pPrDefault/></w:docDefaults>' + latent + basePara + baseTable + styles.join('') + '</w:styles>')
  if (abstracts.length) put('word/numbering.xml', xmlHead + root('numbering') + bullets.join('') + abstracts.join('') + nums.join('') + '</w:numbering>')
  out.delete('word/_rels/numbering.xml.rels')
  if (numRels.length) put('word/_rels/numbering.xml.rels', xmlHead + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + numRels.join('') + '</Relationships>')
  put('word/emptyheader.xml', xmlHead + root('hdr') + '<w:p/></w:hdr>')
  put('word/emptyfooter.xml', xmlHead + root('ftr') + '<w:p/></w:ftr>')
  for (const k of ['header', 'footer']) {
    rels.push(`<Relationship Id="rIdEmpty${k}" Type="${REL}/${k}" Target="empty${k}.xml"/>`)
    overrides.push(`<Override PartName="/word/empty${k}.xml" ContentType="${CT}${k}+xml"/>`)
  }
  let baseRels = out.get('word/_rels/document.xml.rels').toString('utf8').replace(/<Relationship\b[^>]*\/(?:header|footer|image|hyperlink|numbering)"[^>]*\/>/g, '')
  if (abstracts.length) rels.push(`<Relationship Id="rIdMergedNum" Type="${REL}/numbering" Target="numbering.xml"/>`)
  put('word/_rels/document.xml.rels', baseRels.replace('</Relationships>', rels.join('') + '</Relationships>'))
  let ct = out.get('[Content_Types].xml').toString('utf8').replace(/<Override\b[^>]*PartName="\/word\/(?:(?:header|footer)\d*|numbering)\.xml"[^>]*\/>/g, '')
  if (abstracts.length) overrides.push(`<Override PartName="/word/numbering.xml" ContentType="${CT}numbering+xml"/>`)
  const addExt = [...exts].filter(([e]) => !new RegExp(`Extension="${e}"`, 'i').test(ct)).map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`)
  ct = ct.replace(/(<Types\b[^>]*>)/, (m) => m + addExt.join('')).replace('</Types>', overrides.join('') + '</Types>')
  put('[Content_Types].xml', ct)
  return writeZip([...out])
}
