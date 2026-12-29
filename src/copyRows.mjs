import { types } from 'util'
import map from 'lodash-es/map.js'
import isobj from 'wsemi/src/isobj.mjs'
import cloneRows from './cloneRows.mjs'
import { isRow } from './hasRows.mjs'


//keysRead, 複製之後會自原型鏈讀取之鍵: 型別標籤, 與驅動、JSON.stringify所讀者
let keysRead = new Set(['constructor', 'toPostgres', 'toJSON', 'toISOString', 'valueOf', 'toString', Symbol.toPrimitive, Symbol.toStringTag])


let isData = (d) => Object.hasOwn(d, 'value')


//findData, 自p起沿原型鏈取k之第一個資料屬性之值, 只看描述子而不執行存取器; 遇Proxy即停
let findData = (p, k) => {
    for (; p !== null && !types.isProxy(p); p = Object.getPrototypeOf(p)) {
        let d = Object.getOwnPropertyDescriptor(p, k)
        if (d !== undefined && isData(d)) {
            return d.value
        }
    }
    return undefined
}


//getHidden, 原型鏈上須遮蔽之存取器, 回傳[鍵, 值]之陣列: 可列舉者(chkOrmData讀取之)與keysRead所列者;
//值為略過存取器後, 原型鏈上之第一個資料屬性(如Date之toJSON), 無者為undefined; 原型鏈上有Proxy者無從遮蔽, 回傳null
let getHidden = (proto) => {
    let r = []
    let seen = new Set()
    for (let p = proto; p !== null; p = Object.getPrototypeOf(p)) {
        if (types.isProxy(p)) {
            return null
        }
        for (let k of Reflect.ownKeys(p)) {
            let d = Object.getOwnPropertyDescriptor(p, k)
            if (!seen.has(k) && !isData(d) && (d.enumerable || keysRead.has(k))) {
                r.push([k, findData(p, k)])
            }
            seen.add(k)
        }
    }
    return r
}


//KINDS, 其後之處理以原型或instanceof辨認之內建型別
let KINDS = [[types.isDate, Date], [types.isMap, Map], [types.isSet, Set], [types.isArrayBuffer, ArrayBuffer], [types.isSharedArrayBuffer, SharedArrayBuffer]]


//getViewName, 取型別陣列之類別名稱(由內部槽, 他領域者亦同), DataView為undefined
let getViewName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get


//classOf, 內建值之本領域同類建構函數, 不屬KINDS與型別陣列、DataView者為undefined
let classOf = (v) => ArrayBuffer.isView(v) ? globalThis[getViewName.call(v) ?? 'DataView'] : KINDS.find(([fit]) => fit(v))?.[1]


//localOf, 來自他領域(如vm、jest)之內建值, 回傳本領域之同類建構函數, 其餘(本領域者、子類別、原型被置換者)為null; 只看描述子, 不執行呼叫端之程式
export let localOf = (v) => {
    let C = classOf(v)
    let p = C === undefined ? null : Object.getPrototypeOf(v)
    if (p === null || p === C.prototype || types.isProxy(p)) {
        return null
    }
    let F = Object.getOwnPropertyDescriptor(p, 'constructor')?.value
    let isNative = typeof F === 'function' && Function.prototype.toString.call(F) === `function ${C.name}() { [native code] }`
    return isNative && Object.getOwnPropertyDescriptor(F, 'prototype')?.value === p ? C : null
}


//hideAccessors, 於複本之各層物件遮蔽繼承之存取器(帳本R32), 令其後之檢核與寫入皆不執行呼叫端之程式, 檢核所見即寫入之值
//以自有不可列舉之資料屬性遮蔽, 不改變自有可列舉之欄位與原型; 惟一般物件之原型鏈上有Proxy者, 原型改為Object.prototype
//內建Date不遮蔽: 其時刻以內部槽讀取, 而作為主鍵者不得帶自有屬性
//origins, 呼叫端之原物件(見cloneRows), 仍為原物件者不得改動, 亦不再讀取其標籤
export let hideAccessors = (rows, origins = new WeakSet()) => {
    let memo = new Map()
    let seen = new Set()
    let stack = [rows]
    while (stack.length > 0) {
        let v = stack.pop()
        if (v === null || typeof v !== 'object' || seen.has(v) || origins.has(v)) {
            continue
        }
        seen.add(v)

        //他領域之內建值, 原型改為本領域之同類, 令其結果與本領域者相同
        let C = localOf(v)
        if (C !== null) {
            Object.setPrototypeOf(v, C.prototype)
        }

        //位元組值沒有須走訪之成員
        if (ArrayBuffer.isView(v)) {
            continue
        }

        let proto = Object.getPrototypeOf(v)
        if (!memo.has(proto)) {
            memo.set(proto, proto === Date.prototype ? [] : getHidden(proto))
        }
        let hidden = memo.get(proto)
        if (hidden === null && !Array.isArray(v) && !types.isMap(v) && !types.isSet(v) && !types.isDate(v)) {
            Object.setPrototypeOf(v, Object.prototype)
        }
        for (let [k, value] of hidden ?? []) {
            if (!Object.hasOwn(v, k)) {
                Object.defineProperty(v, k, { __proto__: null, value, writable: true, enumerable: false, configurable: true }) //描述子null原型, 免受Object.prototype.get/set汙染
            }
        }

        //Map之鍵不複製, 仍為呼叫端之物件, 故只走訪其值
        if (types.isMap(v)) {
            Map.prototype.forEach.call(v, (e) => stack.push(e))
        }
        if (types.isSet(v)) {
            Set.prototype.forEach.call(v, (e) => stack.push(e))
        }
        for (let k of Object.keys(v)) {
            stack.push(v[k])
        }
    }
    return rows
}


//toPlain, 自訂標籤之列(cloneRows不複製者)改為只含其自有欄位之一般物件; arguments物件不是一列, 惟其複本為一般物件而無從分辨, 故先轉為陣列; 其餘原樣
let toPlain = (v) => {
    if (types.isArgumentsObject(v)) {
        return Array.from(v)
    }
    return isobj(v) || !isRow(v) ? v : { ...v }
}


//copyRows, 複製寫入入口之data(hasRows已判定為有列者), 一律回傳陣列; 自訂標籤之列於複製後換回其原型
//讀取成員而拋錯者不攔截, 由呼叫端轉為其既有之錯誤
let copyRows = (data) => {
    let origins = new WeakSet()
    let vs = map(Array.isArray(data) ? data : [data], (v) => v)
    let ps = map(vs, toPlain)
    let rows = cloneRows(ps, origins)
    rows.forEach((r, k) => {
        if (ps[k] !== vs[k] && !Array.isArray(r)) {
            Object.setPrototypeOf(r, Object.getPrototypeOf(vs[k]))
        }
    })
    return hideAccessors(rows, origins)
}


//chkRows, 檢核整批之各元素皆為一列(帳本R31), 回傳null或錯誤訊息
export let chkRows = (rows) => {
    let k = rows.findIndex((v) => !isRow(v))
    return k < 0 ? null : `invalid data[${k}]: must be an object`
}


export default copyRows
