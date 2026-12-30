//寫入路徑(insert、insertBulk、save)與DDL(createTable)之SQL產生與名稱檢核, 規則見sgud/rule/rulebook_write.md R7、rulebook_sql.md R9, 規格句W1、W2、W4~W7:
// 1. INSERT為手寫參數化SQL: 所有值皆以綁定參數送出, 含type鍵之物件(如GeoJSON)、Date、陣列、Buffer皆為一般值(不會被當成子查詢);
//    物件值由pg序列化(JSON.stringify, 或其toPostgres); save之JSON、JSONB欄者先序列化恰一次, 比較與送出皆用該份文字(jsonTexts, R33)
// 2. 欄名於INSERT以雙引號引用並將內含之雙引號加倍; 含NUL或孤立代理字元之鍵為檢核錯誤
// 3. UPDATE(save之autoInsert:false)之資料鍵須為識別字(含63 bytes與系統欄檢核), 不得為帶引號/點/空白之鍵; $inc/$dec/$custom等鍵不具特殊意義
// 4. ON CONFLICT之主鍵名與更新欄一律雙引號引用, 更新欄與INSERT欄單同一來源(colsOf), 且略過值為undefined之鍵;
//    save之語句(genUpsert)另帶WHERE, 存入後之內容與現值相同者不更新(R26); 其UPDATE(genUpdate)則一併回傳內容是否改變
// 5. createTable之表名須為引用後僅由雙引號識別字構成者(cvTable), 欄名/主鍵名須為識別字(isColumnName)
// 6. 驅動會存錯之值於寫入前換為驅動可正確送出者(R28): 第一層之ArrayBuffer與SharedArrayBuffer(bytesToBuffer), JSON欄之陣列(jsonArrays); Blob無從同步取得內容(blobColOf), 數值、日期、布林欄之位元組值與BYTEA欄之陣列會存成他值(unfitOf), 皆為錯誤
import isEqual from 'lodash-es/isEqual.js'
import map from 'lodash-es/map.js'
import chkOrmStr from 'wsemi/src/chkOrmStr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import { cvColumn, isDateValue } from './cvFind.mjs'
import { ALIAS, quoteTable, splitDots, tableNames, isLongName } from './buildSql.mjs'
export { quoteTable }


let isOwnEnum = Object.prototype.propertyIsEnumerable

/**
 * 引用欄名(或主鍵名): 加雙引號並將內含雙引號加倍
 *
 * @param {String} k 輸入名稱
 * @returns {String} 回傳引用後之名稱
 */
export let quoteKey = (k) => `"${String(k).replace(/"/g, '""')}"`

//reQuoted, 引用後之表名須全由雙引號識別字以.相接而成(內含之雙引號須成對加倍); 兩種選項互斥(首字元不同), 無回溯風險
let reQuoted = /^"(?:[^"]|"")+"(?:\."(?:[^"]|"")+")*$/

//reBareSeg, 未加引號表名之一段(以.分隔): PostgreSQL未引號識別字形(字母或底線開頭, 其後字母/組合符號/數字/底線/$)
let reBareSeg = /^[\p{L}_][\p{L}\p{M}\p{N}_$]*$/u

/**
 * 檢核並引用createTable之表名
 *
 * 兩種形式擇一: ①未含雙引號者, 以.分隔之每一段須為識別字形(reBareSeg), 即一般名稱或schema.table
 * (含空白、連字號、分號、關鍵字等者一律拒絕, 如'IF NOT EXISTS t'不再被當成DDL片段);
 * ②含雙引號者須為完整雙引號名稱(內含之雙引號成對加倍, 以.相接).
 * 兩者經quoteTable(與insert、save等路徑同法)引用後, 須全由雙引號識別字以.相接而成;
 * 否則(含未成對之雙引號、被原樣輸出之JSON取值運算子或::轉型尾巴、空片段、.*)一律拒絕.
 * 不接受非字串、空字串、含NUL或孤立代理字元者, 與任一段名稱(去引號後)逾63 bytes者(被伺服器截短而指到他表).
 *
 * @param {String} table 輸入表名
 * @returns {String} 回傳引用後之表名
 * @throws {Error} 不合時拋出Error('invalid table name'), 訊息不回顯表名
 */
export function cvTable(table) {
    if (!isstr(table) || table === '' || chkOrmStr(table) !== null) {
        throw new Error('invalid table name')
    }
    if (!table.includes('"') && !splitDots(table).every((s) => reBareSeg.test(s))) {
        throw new Error('invalid table name')
    }
    let q = null
    try {
        q = quoteTable(table)
    }
    catch (err) {
        throw new Error('invalid table name')
    }
    if (!reQuoted.test(q) || tableNames(table).some(isLongName)) {
        throw new Error('invalid table name')
    }
    return q
}

/**
 * 是否為識別字型欄名(同find與UPDATE資料鍵之文法: Unicode字母/底線開頭, 其後字母/組合符號/數字/底線, 至多63 bytes)
 *
 * 與find同: 63 bytes上限與系統欄名(ctid tableoid xmin xmax cmin cmax)拒收
 *
 * @param {*} k 輸入名稱
 * @returns {Boolean} 回傳布林值
 */
export let isColumnName = (k) => {
    try {
        cvColumn(k)
    }
    catch (err) {
        return false
    }
    return true
}

//colsOf, 一筆數據將被寫入之欄名: 自有可列舉且值非undefined之鍵(INSERT欄單與ON CONFLICT更新欄之唯一來源);
//含NUL或孤立代理字元者拋檢核錯誤(NUL令extended協定之Parse截斷, 孤立代理字元經UTF-8變為U+FFFD而指到他欄); 訊息不回顯該鍵
let colsOf = (r) => {
    let ks = []
    for (let k of Object.keys(r)) {
        if (r[k] !== undefined) {
            if (chkOrmStr(k) !== null) {
                throw new Error('invalid data key: contains NUL or an unpaired surrogate')
            }
            ks.push(k)
        }
    }
    return ks
}

/**
 * 產生INSERT語句(參數化)
 *
 * 輸出格式: insert into "表" ("k1", "k2") values ($1, $2), ($3, DEFAULT).
 * 欄位為各筆值非undefined之鍵的聯集(依首次出現順序), 該筆無值者填DEFAULT, null填null, 其餘為綁定參數.
 *
 * @param {String} table 輸入表名(依quoteTable規則引用, 可含schema)
 * @param {Array} rows 輸入數據物件陣列
 * @param {String} [alias=''] 輸入資料表別名, 供ON CONFLICT之WHERE引用現值, 空字串者不加
 * @returns {Object} 回傳{query,values}
 * @throws {Error} 沒有任何可寫入之欄位時拋出Error('no column to insert'); 欄名含NUL或孤立代理字元時拋出Error('invalid data key: ...')
 */
export function genInsert(table, rows, alias = '') {
    let ks = []
    let seen = new Set()
    for (let r of rows) {
        for (let k of colsOf(r)) {
            if (!seen.has(k)) {
                seen.add(k)
                ks.push(k)
            }
        }
    }
    if (ks.length === 0) {
        throw new Error('no column to insert')
    }
    let values = []
    let tuples = rows.map((r) => {
        let cs = ks.map((k) => {
            let v = isOwnEnum.call(r, k) ? r[k] : undefined //僅取自有可列舉屬性(同colsOf): 某列缺少之鍵不得讀到被汙染之Object.prototype, 亦不讀自有不可列舉屬性
            if (v === undefined) {
                return 'DEFAULT'
            }
            if (v === null) {
                return 'null'
            }
            values.push(v)
            return `$${values.length}`
        })
        return `(${cs.join(', ')})`
    })
    let as = alias === '' ? '' : ` as ${quoteKey(alias)}`
    let query = `insert into ${quoteTable(table)}${as} (${ks.map(quoteKey).join(', ')}) values ${tuples.join(', ')}`
    return { query, values }
}

//ALIAS_OLD, genUpdate內更新前之列之別名
let ALIAS_OLD = '$o'

//rowOf, 由資料表別名(已引用)與欄名產生記錄表達式, 供*<>比對
let rowOf = (t, ks) => `ROW(${ks.map((k) => `${t}.${quoteKey(k)}`).join(', ')})::record`

/**
 * 產生ON CONFLICT子句(主鍵衝突時更新或跳過)
 *
 * 更新欄為該筆數據將被INSERT(同colsOf)且非主鍵之欄: ON CONFLICT ("pk") DO UPDATE SET "k" = EXCLUDED."k", ...;
 * 值為undefined之鍵不在INSERT欄單內, 不更動既有欄亦不被引用; 無更新欄(或未給數據)時為DO NOTHING.
 * 主鍵名與欄名皆以quoteKey引用.
 *
 * 給予alias者另加WHERE: 更新欄之現值與EXCLUDED(已依欄位型別轉換, 即存入後之內容)全部相同者不更新, 語句亦不回傳該列.
 * 以記錄之*<>比對其內部表示而不用IS DISTINCT FROM: 後者依型別之相等運算子, 沒有該運算子之型別(json、point、xml等)使語句失敗,
 * 且視citext之'A'與'a'、numeric之1.5與1.50為相同而遺失更新; *<>只在內容完全相同時才判為相同. 須轉型為record: ROW與ROW直接比對時*<>作用於各欄型別而不存在.
 *
 * @param {String} pk 輸入主鍵名
 * @param {Object} [row] 輸入數據物件, 未給時為DO NOTHING
 * @param {String} [alias=''] 輸入資料表別名, 須與genInsert所給者相同, 空字串者不加WHERE
 * @returns {String} 回傳ON CONFLICT子句
 * @throws {Error} 欄名含NUL或孤立代理字元時拋出Error('invalid data key: ...')
 */
export function genConflict(pk, row, alias = '') {
    let c = `ON CONFLICT (${quoteKey(pk)})`
    let ks = row ? colsOf(row).filter((k) => k !== pk) : []
    if (ks.length === 0) {
        return `${c} DO NOTHING`
    }
    c = `${c} DO UPDATE SET ${ks.map((k) => `${quoteKey(k)} = EXCLUDED.${quoteKey(k)}`).join(', ')}`
    if (alias === '') {
        return c
    }
    return `${c} WHERE ${rowOf(quoteKey(alias), ks)} *<> ${rowOf('EXCLUDED', ks)}`
}

/**
 * 產生save(autoInsert)之語句(參數化): 主鍵不存在則插入, 存在且內容不同則更新
 *
 * 回傳列之inserted: true為插入, false為更新; 沒有回傳列者為主鍵已存在而未更新(存入後之內容與現值相同, 或沒有可更新之欄).
 *
 * @param {String} table 輸入表名(依quoteTable規則引用, 可含schema)
 * @param {String} pk 輸入主鍵名
 * @param {Object} row 輸入數據物件
 * @returns {Object} 回傳{query,values}
 * @throws {Error} 同genInsert
 */
export function genUpsert(table, pk, row) {
    let { query, values } = genInsert(table, [row], ALIAS)
    return { query: `${query} ${genConflict(pk, row, ALIAS)} RETURNING (xmax = 0) AS inserted`, values }
}

/**
 * 產生save(autoInsert為false)之語句(參數化): 只更新既有列, 並回報存入後之內容是否改變
 *
 * 回傳列之modified: 更新前後之內容不同為true. 沒有回傳列者為主鍵不存在.
 * 新值須經欄位型別轉換後才能與現值比對, 於WHERE內無從取得, 故內容相同者仍執行更新, 只於RETURNING比對(比對方式同genConflict).
 * 更新前之值由FROM內之子查詢取得並以FOR NO KEY UPDATE鎖定(與UPDATE非主鍵欄相同之鎖), 他方正在更新同一列時待其完成後取其最新值.
 *
 * @param {String} table 輸入表名(依quoteTable規則引用, 可含schema)
 * @param {String} pk 輸入主鍵名
 * @param {String|Number|Date} pkv 輸入主鍵值
 * @param {Object} cols 輸入待更新之欄(不含主鍵, 至少一欄, 值皆不為undefined, 鍵已由cvColumns檢核)
 * @param {Boolean} [isKnown=true] 輸入各欄是否皆為資料表既有之欄; 為false者不比對(一律視為改變), 欄不存在之錯誤由SET回報而帶表名
 * @returns {Object} 回傳{query,values}
 */
export function genUpdate(table, pk, pkv, cols, isKnown = true) {
    let ks = Object.keys(cols)
    let tb = quoteTable(table)
    let [now, old] = [ALIAS, ALIAS_OLD].map(quoteKey)
    let where = `${quoteKey(pk)} = $${ks.length + 1}`
    let sets = ks.map((k, i) => `${quoteKey(k)} = $${i + 1}`).join(', ')
    let values = [...ks.map((k) => cols[k]), pkv]
    if (!isKnown) {
        return { query: `update ${tb} set ${sets} where ${where} returning true as modified`, values }
    }
    let from = `(select ${ks.map(quoteKey).join(', ')} from ${tb} where ${where} for no key update) as ${old}`
    return {
        query: `update ${tb} as ${now} set ${sets} from ${from} where ${now}.${where} returning ${rowOf(old, ks)} *<> ${rowOf(now, ks)} as modified`,
        values,
    }
}

//oidJson, oidJsonb, 驅動會解析為JS值之JSON欄型別(json、jsonb)之oid, 為PostgreSQL之固定值
let oidJson = 114
let oidJsonb = 3802
let isJsonCol = (oid) => oid === oidJson || oid === oidJsonb

//oidBytea, oidsNoBytes, BYTEA與數值、日期、布林各型別(bool int8 int2 int4 oid float4 float8 money date time timestamp timestamptz interval timetz numeric)之oid, 為PostgreSQL之固定值
let oidBytea = 17
let oidsNoBytes = [16, 20, 21, 23, 26, 700, 701, 790, 1082, 1083, 1114, 1184, 1186, 1266, 1700]

//cvFields, 逐一轉換一筆數據之第一層欄位值(自有可列舉屬性), 皆無異動時回傳原物件, 有異動時另建新物件: 列可能即為呼叫端之物件(無法複製者), 不得改寫;
//另建者帶同自有不可列舉之屬性, 即遮蔽原型上存取器者(R32): 其後之讀取與事件之data仍不執行呼叫端之程式. 以本函數另建者皆於此一處補回
let cvFields = (row, fun) => {
    let ks = Object.keys(row)
    let vs = ks.map((k) => row[k])
    let ts = vs.map((v, i) => fun(v, ks[i]))
    if (ts.every((t, i) => Object.is(t, vs[i]))) {
        return row
    }
    let r = Object.create(Object.getPrototypeOf(row))
    ks.forEach((k, i) => {
        Object.defineProperty(r, k, { __proto__: null, value: ts[i], enumerable: true, writable: true, configurable: true }) //描述子null原型, 免受Object.prototype.get/set汙染
    })
    for (let k of Reflect.ownKeys(row)) {
        let d = Object.getOwnPropertyDescriptor(row, k)
        if (!d.enumerable) {
            Object.defineProperty(r, k, { __proto__: null, ...d })
        }
    }
    return r
}

/**
 * 由驅動查詢結果之fields建立欄名與型別之對照表，供isSameStored、unfitOf、jsonArrays、jsonTexts共用(R34)
 *
 * @param {Array} fields 輸入資料表各欄(用其name與dataTypeID)
 * @returns {Map} 回傳欄名→型別oid之Map
 */
export function columnTypes(fields) {
    return new Map(map(fields, (f) => [f.name, f.dataTypeID]))
}

//ArrayBuffer、SharedArrayBuffer、Blob以instanceof判定: 每一欄值皆須判定, 以內部槽判定者(wsemi之isab、isblob)對其他值每次耗時數微秒, 大批寫入時逾其餘檢核之總和(十萬列各8欄約多4秒)
//他領域(如vm)之ArrayBuffer、SharedArrayBuffer已於複製時轉為本領域(copyRows). Blob只認執行環境之全域類別: Node.js之他領域沒有Blob; 其他實作(如jsdom)之同名物件為一般物件;
//  不改看標籤: Blob等不複製而仍為呼叫端之原物件, 讀取標籤會執行其原型上之存取器(R32)
/**
 * 將一筆數據第一層之ArrayBuffer與SharedArrayBuffer換為同一段記憶體之Buffer(R28)
 *
 * 驅動以Buffer送出型別陣列與DataView所指之範圍, 故不在此處置; ArrayBuffer與SharedArrayBuffer則被當成一般物件而送出{}.
 *
 * @param {Object} row 輸入數據物件
 * @returns {Object} 回傳數據物件, 沒有此類值者為原物件, 否則為新物件
 */
export function bytesToBuffer(row) {
    return cvFields(row, (v) => v instanceof ArrayBuffer || v instanceof SharedArrayBuffer ? Buffer.from(v) : v)
}

/**
 * 取一筆數據第一層之值為Blob(含File; 只認執行環境之全域類別)之欄名, 其內容只能非同步取得, 驅動會送出{}(R28)
 *
 * 自帶toPostgres或toJSON者以其回傳值存入, 不在此列.
 *
 * @param {Object} row 輸入數據物件
 * @returns {String|undefined} 回傳第一個此種值之欄名, 沒有者為undefined
 */
export function blobColOf(row) {
    return Object.keys(row).find((k) => row[k] instanceof Blob && typeof row[k].toPostgres !== 'function' && typeof row[k].toJSON !== 'function')
}

/**
 * 判定一筆數據第一層是否有陣列或位元組值, 有者須知欄位型別才能決定送出之形式或拒絕(R28)
 *
 * @param {Object} row 輸入數據物件, 其ArrayBuffer與SharedArrayBuffer須已換為Buffer
 * @returns {Boolean} 回傳是否有陣列或位元組值布林值
 */
export function needTypes(row) {
    return Object.keys(row).some((k) => Array.isArray(row[k]) || ArrayBuffer.isView(row[k]))
}

/**
 * 取一筆數據第一層不可存入其欄之值之名稱與欄名(R28)
 *
 * 驅動將位元組值以二進位格式送出, 數值、日期、布林欄依其內部格式解讀而存成他值(INTEGER欄之Buffer.from('1234')存為825373492), 位元組數不合者才由資料庫拒絕;
 * 陣列則以PostgreSQL陣列之文字送出, BYTEA欄存入該文字({"1","2"})之位元組. 文字類、JSON、UUID等欄之位元組值由資料庫依內容存入或拒絕, 不在此列.
 * 自帶toPostgres之物件為驅動之自訂出口, 照其回傳值送出, 亦不在此列.
 *
 * @param {Object} row 輸入數據物件, 其ArrayBuffer與SharedArrayBuffer須已換為Buffer
 * @param {Map} types 輸入欄名與型別之對照表(columnTypes)
 * @returns {Object|null} 回傳第一個不可存入者{what,col}, what為值之名稱('bytes'或'an array'), col為欄名, 皆可存入者為null
 */
export function unfitOf(row, types) {
    for (let col of Object.keys(row)) {
        let v = row[col]
        let isView = ArrayBuffer.isView(v)
        if (!isView && !Array.isArray(v)) {
            continue
        }
        let oid = types.get(col)
        if (isView ? oidsNoBytes.includes(oid) : oid === oidBytea) {
            return { what: isView ? 'bytes' : 'an array', col }
        }
    }
    return null
}

/**
 * 將一筆數據內JSON欄之陣列換為以JSON.stringify送出者(R28)
 *
 * 驅動將陣列一律以PostgreSQL陣列之文字({1,2})送出, 對JSON欄而言[]成為{}, 其餘不是有效之JSON.
 * 以toPostgres包裝而不在此序列化: 無法序列化者(循環、bigint等)與物件值同由驅動回報.
 *
 * @param {Object} row 輸入數據物件
 * @param {Map} types 輸入欄名與型別之對照表(columnTypes)
 * @returns {Object} 回傳數據物件, 沒有須轉換者為原物件, 否則為新物件
 */
export function jsonArrays(row, types) {
    return cvFields(row, (v, k) => Array.isArray(v) && isJsonCol(types.get(k)) ? { toPostgres: () => JSON.stringify(v) } : v)
}

//JsonText, 已序列化之JSON欄值: 建構時序列化恰一次, 驅動經toPostgres取得同一份文字; 無法序列化者(循環、bigint、toJSON拋錯)於驅動取值時才拋出原值, 由驅動回報
class JsonText {
    constructor(v) {
        this.text = undefined //toJSON回傳undefined者亦為undefined, 送出為NULL
        this.errs = []
        try {
            this.text = JSON.stringify(v)
        }
        catch (err) {
            this.errs.push(err)
        }
    }

    toPostgres() {
        if (this.errs.length > 0) {
            throw this.errs[0]
        }
        return this.text
    }
}

//isCustom, 自帶toPostgres者為驅動之自訂出口, 照其回傳值送出; 陣列者驅動不看toPostgres; 讀取而拋錯者(無法複製而仍為原物件者之存取器)亦交由驅動回報
let isCustom = (v) => {
    try {
        return v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.toPostgres === 'function'
    }
    catch (err) {
        return true
    }
}

/**
 * 將一筆數據內JSON欄之物件與陣列序列化恰一次, 供save比較與送出共用(R33)
 *
 * 不以JSON.stringify送出者(純量、Date、位元組值、自帶toPostgres者)原樣.
 *
 * @param {Object} row 輸入數據物件
 * @param {Map} types 輸入欄名與型別之對照表(columnTypes)
 * @returns {Object} 回傳數據物件, 沒有須轉換者為原物件, 否則為新物件
 */
export function jsonTexts(row, types) {
    let isText = (v) => v !== null && typeof v === 'object' && !isCustom(v) && !isDateValue(v) && !ArrayBuffer.isView(v)
    return cvFields(row, (v, k) => isJsonCol(types.get(k)) && isText(v) ? new JsonText(v) : v)
}

//isPrim, 非null之純量(驅動以其文字送出)
let isPrim = (v) => ['string', 'number', 'boolean', 'bigint'].includes(typeof v)

/**
 * 判定一欄之待寫入值存入後是否與現值相同(save之快速路徑, R26)
 *
 * 只在能確定相同時回傳true, 其餘(含須由資料庫轉換才知者, 如日期字串、NUMERIC(p,s)之捨入、CHAR(n)之補空白)回傳false而照常送出語句:
 * 1. 自帶toPostgres者一律不判為相同: 送出者為其回傳值, 與其欄位無關.
 * 2. JSON欄之物件與陣列以將送出之文字(jsonTexts)判定(R33): json保留文字, 故文字須與現值再序列化者全等(鍵之次序不同即不同); jsonb解析後比對, 不看鍵之次序.
 *    讀回為null者無從分辨JSON之null與NULL, 不判為相同.
 * 3. JSON欄之字串一律不判為相同: 送入之字串為JSON文字('5'存入後為數字5), 讀回之字串為其內容, 兩者相等不代表相同; 解析後再比對亦不可, 其數字可能超出JS之精度.
 * 4. 與讀回之值相同者.
 * 5. JSON以外之欄: 兩者皆為純量而文字相同者(如BIGINT與NUMERIC欄讀回為字串'5', 待寫入為數字5).
 *
 * @param {*} v 輸入待寫入值, 不為undefined, JSON欄之物件與陣列須已經jsonTexts轉換
 * @param {*} cur 輸入以驅動讀回之現值
 * @param {Integer} [oid] 輸入該欄型別之oid, 即驅動查詢結果fields之dataTypeID
 * @returns {Boolean} 回傳是否相同布林值
 */
export function isSameStored(v, cur, oid) {
    if (v instanceof JsonText) {
        if (v.text === undefined || cur === null) {
            return false //無法序列化者與存為NULL者照常送出
        }
        return oid === oidJson ? v.text === JSON.stringify(cur) : isEqual(JSON.parse(v.text), cur)
    }
    let isJson = isJsonCol(oid)
    if (isCustom(v) || (isJson && typeof v === 'string')) {
        return false
    }
    return isEqual(v, cur) || (!isJson && isPrim(v) && isPrim(cur) && String(v) === String(cur))
}

/**
 * 檢核UPDATE之欄名鍵須為識別字
 *
 * @param {Array} ks 輸入欄名陣列
 * @throws {Error} 不合文法時拋出Error('unsupported column name [k]')
 */
export function cvColumns(ks) {
    for (let k of ks) {
        cvColumn(k)
    }
}
