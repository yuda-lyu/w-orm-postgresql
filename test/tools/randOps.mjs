//隨機操作之產生器: 同一種子得到相同之操作序列, 供api-write-safety之隨機檢查與改版前後之比對使用
//  mkOps(seed, n)回傳n個{ fn, make }: fn為公開函數名稱, make()每次產生內容相同之全新引數; 資料表之欄見DDL


//DDL, 隨機操作所用資料表之各欄
export let DDL = 'id TEXT PRIMARY KEY, n INTEGER, big BIGINT, f DOUBLE PRECISION, t TEXT, b BOOLEAN, d TIMESTAMPTZ, y BYTEA, js JSON, jb JSONB, ia INTEGER[]'


//mkRand, 由種子產生0~1之亂數函數(mulberry32)
export let mkRand = (seed) => {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6D2B79F5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

class Row {
    constructor(o) {
        Object.assign(this, o)
    }

    get size() {
        return 1
    }
}

let pick = (rd, vs) => vs[Math.floor(rd() * vs.length)]
let int = (rd, n) => Math.floor(rd() * n)

//genBytes, 長度0~39之位元組
let genBytes = (rd) => Uint8Array.from({ length: int(rd, 40) }, () => int(rd, 256))

//genJson, JSON欄之值: 任意巢狀, 物件之鍵依固定次序
let genJson = (rd, depth = 0) => {
    let scalars = [
        () => int(rd, 3),
        () => rd() * 1000 - 500,
        () => pick(rd, ['', 'x', '中文', '😀', 'a.b', '$c']),
        () => rd() < 0.5,
        () => null,
        () => undefined,
        () => new Date(int(rd, 1e12)),
        () => genBytes(rd),
        () => /a.b/i,
    ]
    let nests = [
        () => genFields(rd, depth + 1),
        () => Array.from({ length: int(rd, 4) }, () => genJson(rd, depth + 1)),
        () => new Map([['k', genJson(rd, depth + 1)]]),
        () => new Row(genFields(rd, depth + 1)),
        () => Object.assign(Object.create(null), genFields(rd, depth + 1)),
    ]
    return pick(rd, depth < 3 ? [...scalars, ...nests, ...nests] : scalars)()
}

//genFields, 數個欄位之物件
let genFields = (rd, depth) => {
    let o = {}
    for (let k of ['a', 'b', 'c', 'd']) {
        if (rd() < 0.5) {
            o[k] = genJson(rd, depth)
        }
    }
    return o
}

//COLS, 各欄之值: 多數可存入, 少數不合該欄之型別
let COLS = {
    n: (rd) => pick(rd, [int(rd, 3), String(int(rd, 3)), int(rd, 1e6), rd() < 0.1 ? 'x' : 1]),
    big: (rd) => pick(rd, [int(rd, 3), BigInt(int(rd, 1e9)), 2 ** 40]),
    f: (rd) => pick(rd, [rd() * 1000 - 500, int(rd, 3), Infinity]),
    t: (rd) => pick(rd, ['', 'x', '中文', '😀', int(rd, 3), true, new Date(5), genFields(rd, 2)]),
    b: (rd) => pick(rd, [true, false, 'true']),
    d: (rd) => pick(rd, [new Date(int(rd, 1e12)), new Date(int(rd, 3)), '2020-01-02T03:04:05Z']),
    y: (rd) => pick(rd, [genBytes(rd), Buffer.from(genBytes(rd)), genBytes(rd).buffer, genBytes(rd).subarray(1), 'txt', rd() < 0.1 ? [1] : genBytes(rd)]),
    js: (rd) => pick(rd, [genFields(rd, 0), genFields(rd, 1), [genJson(rd, 1)], int(rd, 3), '"s"']),
    jb: (rd) => pick(rd, [genFields(rd, 0), genFields(rd, 1), [genJson(rd, 1)], new Row(genFields(rd, 1)), int(rd, 3), '{"b":1,"a":2}']),
    ia: (rd) => pick(rd, [[], [1, 2], [int(rd, 9)], [null, 3]]),
}

let genId = (rd) => `k${int(rd, 8)}`

//genRow, 一列: 主鍵多取自少數幾個值而常重複, 少數未給或不合格; 各欄可為null或undefined
let genRow = (rd) => {
    let r = rd()
    let id = r < 0.93 ? genId(rd) : r < 0.95 ? undefined : r < 0.96 ? '' : r < 0.99 ? 'a\uD800' : genId(rd)
    let o = { id }
    for (let k of Object.keys(COLS)) {
        let r = rd()
        if (r < 0.35) {
            o[k] = COLS[k](rd)
        }
        else if (r < 0.45) {
            o[k] = r < 0.4 ? null : undefined
        }
    }
    if (rd() < 0.01) {
        o.zz = 1
    }
    return rd() < 0.1 ? new Row(o) : o
}

//genRows, 一批: 陣列或單一物件, 偶有同一物件出現多次
let genRows = (rd) => {
    if (rd() < 0.15) {
        return genRow(rd)
    }
    let vs = Array.from({ length: int(rd, 5) }, () => genRow(rd))
    if (vs.length > 1 && rd() < 0.15) {
        vs.push(vs[0])
    }
    return vs
}

let genFind = (rd) => pick(rd, [
    () => ({}),
    () => ({ id: genId(rd) }),
    () => ({ id: { $in: [genId(rd), genId(rd)] } }),
    () => ({ $or: [{ n: int(rd, 3) }, { d: { $lt: new Date(int(rd, 1e12)) } }] }),
    () => ({ t: undefined }),
])()

let GENS = [
    ['insert', (rd) => [genRows(rd), pick(rd, [undefined, { returnList: true }, { returnList: false }])]],
    ['insertBulk', (rd) => [genRows(rd)]],
    ['save', (rd) => [genRows(rd), pick(rd, [undefined, { autoInsert: true }, { autoInsert: false }])]],
    ['save', (rd) => [genRows(rd), pick(rd, [undefined, { autoInsert: false }])]],
    ['save', (rd) => [genRows(rd)]],
    ['del', (rd) => [genRows(rd)]],
    ['delAll', (rd) => [genFind(rd)]],
    ['select', (rd) => [genFind(rd), pick(rd, [{ id: 'asc' }, { n: 'desc', id: 'asc' }])]],
    ['selectByPk', (rd) => [genId(rd)]],
]

//mkOps
export let mkOps = (seed, n) => {
    let rd = mkRand(seed)
    return Array.from({ length: n }, () => {
        let [fn, gen] = pick(rd, GENS)
        let sub = int(rd, 2 ** 31)
        return { fn, make: () => gen(mkRand(sub)) }
    })
}

//toText, 任意結果轉為可比對之文字: 保留型別與鍵之順序, 位元組以十六進位列出
export let toText = (v) => {
    if (v === undefined || v === null || typeof v === 'boolean') {
        return String(v)
    }
    if (typeof v === 'number') {
        return Object.is(v, -0) ? '-0' : String(v)
    }
    if (typeof v !== 'object') {
        return `${typeof v}:${String(v)}`
    }
    if (v instanceof Date) {
        return `Date:${v.getTime()}`
    }
    if (ArrayBuffer.isView(v)) {
        return `${v.constructor.name}:${Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex')}`
    }
    if (v instanceof RegExp) {
        return `RegExp:${v.toString()}`
    }
    if (v instanceof Map) {
        return `Map(${[...v].map(([k, e]) => `${toText(k)}=>${toText(e)}`).join()})`
    }
    if (Array.isArray(v)) {
        return `[${Array.from(v, toText).join()}]`
    }
    return `${v.constructor === undefined ? '' : v.constructor.name}{${Object.keys(v).map((k) => `${JSON.stringify(k)}:${toText(v[k])}`).join()}}`
}
