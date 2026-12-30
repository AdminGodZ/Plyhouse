/**
 * Every country with a flag: its ISO code, the three letters that chess files use for it, and the
 * three letters of ISO where those differ. The chess letters are FIDE's, and ISO's for the countries
 * that FIDE doesn't list. scripts/draw-flags.ts puts the flags on one picture in this order.
 */
const TABLE = `
  ad:AND ae:UAE:ARE af:AFG ag:ANT:ATG ai:AIA al:ALB am:ARM ao:ANG:AGO aq:ATA ar:ARG as:ASA:ASM
  at:AUT au:AUS aw:ARU:ABW ax:ALA az:AZE ba:BIH bb:BAR:BRB bd:BAN:BGD be:BEL bf:BUR:BFA bg:BUL:BGR
  bh:BRN:BHR bi:BDI bj:BEN bl:BLM bm:BER:BMU bn:BRU:BRN bo:BOL bq:BES br:BRA bs:BAH:BHS bt:BHU:BTN
  bv:BVT bw:BOT:BWA by:BLR bz:BIZ:BLZ ca:CAN cc:CCK cd:COD cf:CAF cg:COG ch:SUI:CHE ci:CIV ck:COK
  cl:CHI:CHL cm:CMR cn:CHN co:COL cr:CRC:CRI cu:CUB cv:CPV cw:CUR:CUW cx:CXR cy:CYP cz:CZE
  de:GER:DEU dj:DJI dk:DEN:DNK dm:DMA do:DOM dz:ALG:DZA ec:ECU ee:EST eg:EGY eh:ESH er:ERI es:ESP
  et:ETH eu:EUR fi:FIN fj:FIJ:FJI fk:FLK fm:FSM fo:FAI:FRO fr:FRA ga:GAB gb:GBR gb-eng:ENG
  gb-nir:NIR gb-sct:SCO gb-wls:WLS gd:GRN:GRD ge:GEO gf:GUF gg:GCI:GGY gh:GHA gi:GIB gl:GRL
  gm:GAM:GMB gn:GUI:GIN gp:GLP gq:GEQ:GNQ gr:GRE:GRC gs:SGS gt:GUA:GTM gu:GUM gw:GNB gy:GUY hk:HKG
  hm:HMD hn:HON:HND hr:CRO:HRV ht:HAI:HTI hu:HUN id:INA:IDN ie:IRL il:ISR im:IOM:IMN in:IND io:IOT
  iq:IRQ ir:IRI:IRN is:ISL it:ITA je:JCI:JEY jm:JAM jo:JOR jp:JPN ke:KEN kg:KGZ kh:CAM:KHM ki:KIR
  km:COM kn:SKN:KNA kp:PRK kr:KOR kw:KUW:KWT ky:CAY:CYM kz:KAZ la:LAO lb:LBN lc:LCA li:LIE
  lk:SRI:LKA lr:LBR ls:LES:LSO lt:LTU lu:LUX lv:LAT:LVA ly:LBA:LBY ma:MAR mc:MNC:MCO md:MDA me:MNE
  mf:MAF mg:MAD:MDG mh:MHL mk:MKD ml:MLI mm:MYA:MMR mn:MGL:MNG mo:MAC mp:MNP mq:MTQ mr:MTN:MRT
  ms:MSR mt:MLT mu:MRI:MUS mv:MDV mw:MAW:MWI mx:MEX my:MAS:MYS mz:MOZ na:NAM nc:NCL ne:NIG:NER
  nf:NFK ng:NGR:NGA ni:NCA:NIC nl:NED:NLD no:NOR np:NEP:NPL nr:NRU nu:NIU nz:NZL om:OMA:OMN pa:PAN
  pe:PER pf:PYF pg:PNG ph:PHI:PHL pk:PAK pl:POL pm:SPM pn:PCN pr:PUR:PRI ps:PLE:PSE pt:POR:PRT
  pw:PLW py:PAR:PRY qa:QAT re:REU ro:ROU rs:SRB ru:RUS rw:RWA sa:KSA:SAU sb:SOL:SLB sc:SEY:SYC
  sd:SUD:SDN se:SWE sg:SGP sh:SHN si:SLO:SVN sj:SJM sk:SVK sl:SLE sm:SMR sn:SEN so:SOM sr:SUR
  ss:SSD st:STP sv:ESA:SLV sx:SXM sy:SYR sz:SWZ tc:TCA td:CHA:TCD tf:ATF tg:TOG:TGO th:THA tj:TJK
  tk:TKL tl:TLS tm:TKM tn:TUN to:TGA:TON tr:TUR tt:TTO tv:TUV tw:TPE:TWN tz:TAN:TZA ua:UKR ug:UGA
  um:UMI us:USA uy:URU:URY uz:UZB va:VAT vc:VIN:VCT ve:VEN vg:IVB:VGB vi:ISV:VIR vn:VIE:VNM
  vu:VAN:VUT wf:WLF ws:WSM xk:KOS ye:YEM yt:MYT za:RSA:ZAF zm:ZAM:ZMB zw:ZIM:ZWE
`
const ROWS = TABLE.trim()
  .split(/\s+/)
  .map((row) => row.split(':'))

/** ISO codes such as `ch`, and `gb-eng` for England. */
export const COUNTRIES: readonly string[] = ROWS.map(([code]) => code)
export const FLAG_COLUMNS = 16
export const FLAG_ROWS = Math.ceil(COUNTRIES.length / FLAG_COLUMNS)

/** Letters that older files have, mostly the Olympic ones. */
const OLD_LETTERS = 'cg:CGO fo:FAR gw:GBS lb:LIB mc:MON ro:ROM sg:SIN tt:TRI ws:SAM'

const LETTERS = new Map(ROWS.map(([code, letters]) => [code, letters]))
const BY_LETTERS = new Map<string, string>()
for (const [code, chess, iso] of [...ROWS, ...OLD_LETTERS.split(' ').map((row) => row.split(':'))])
  for (const letters of [code.toUpperCase(), chess, iso])
    if (letters && (letters === chess || !BY_LETTERS.has(letters))) BY_LETTERS.set(letters, code)

/** The country that `letters` of a chess file mean, such as `SUI`, `CHE` or `CH`. */
export const countryOf = (letters: string | undefined): string | undefined =>
  letters ? BY_LETTERS.get(letters.trim().toUpperCase()) : undefined

/** What a chess file calls the country. */
export const countryLetters = (code: string): string => LETTERS.get(code)!

/** Where Unicode has no name, a long one or an uncommon one. */
const NAMES: Record<string, string> = {
  'gb-eng': 'England',
  'gb-nir': 'Northern Ireland',
  'gb-sct': 'Scotland',
  'gb-wls': 'Wales',
  hk: 'Hong Kong',
  mm: 'Myanmar',
  mo: 'Macao',
  ps: 'Palestine'
}
/** Other names that people may look for. */
const ALSO: Record<string, string> = {
  ae: 'Emirates',
  cd: 'Zaire',
  ci: 'Ivory Coast',
  cv: 'Cabo Verde',
  cz: 'Czech Republic',
  gb: 'UK Great Britain',
  kp: 'DPRK',
  mk: 'Macedonia',
  mm: 'Burma',
  nl: 'Holland',
  sz: 'Swaziland',
  tl: 'East Timor',
  tr: 'Turkey',
  tw: 'Chinese Taipei',
  us: 'USA America',
  va: 'Holy See'
}

let names: Intl.DisplayNames | undefined
export function countryName(code: string): string {
  names ??= new Intl.DisplayNames('en', { type: 'region' })
  return NAMES[code] ?? names.of(code.toUpperCase())!
}

/** Without accents and capitals, as people type. */
const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/’/g, "'")
    .toLowerCase()

let sorted: { code: string; words: string }[] | undefined
/** The countries that `search` could mean, by name. Those that begin with it come first. */
export function findCountries(search: string): string[] {
  sorted ??= COUNTRIES.map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map(({ code, name }) => ({
      code,
      words: plain(` ${name} ${ALSO[code] ?? ''} ${countryLetters(code)}`)
    }))
  const wanted = plain(search.trim())
  if (!wanted) return sorted.map(({ code }) => code)
  const rank = ({ words }: { words: string }): number =>
    words.startsWith(` ${wanted}`) ? 0 : words.includes(` ${wanted}`) ? 1 : 2
  return sorted
    .filter(({ words }) => words.includes(wanted))
    .sort((a, b) => rank(a) - rank(b))
    .map(({ code }) => code)
}
