import { types } from 'util'
import map from 'lodash-es/map.js'
import isobj from 'wsemi/src/isobj.mjs'
import cloneRows from './cloneRows.mjs'
import copyBytes from './copyBytes.mjs'
import { isRow } from './hasRows.mjs'
import hideAccessors from './hideAccessors.mjs'


//keys, 複製之後會自原型鏈讀取之鍵: 型別標籤, 與驅動、JSON.stringify所讀者
let keys = ['constructor', 'toPostgres', 'toJSON', 'toISOString', 'valueOf', 'toString', Symbol.toPrimitive, Symbol.toStringTag]


//isForeignNative, 內建值v是否恰為他領域(如vm、jest)之內建類別C之實例; 本領域者、子類別、原型被置換者為false; 只看描述子, 不執行呼叫端之程式
export let isForeignNative = (v, C) => {
    let p = Object.getPrototypeOf(v)
    if (p === null || p === C.prototype || types.isProxy(p)) {
        return false
    }
    let F = Object.getOwnPropertyDescriptor(p, 'constructor')?.value
    let isNative = typeof F === 'function' && Function.prototype.toString.call(F) === `function ${C.name}() { [native code] }`
    return isNative && Object.getOwnPropertyDescriptor(F, 'prototype')?.value === p
}


//copyRows, 複製寫入入口之data(hasRows已判定為有列者)並遮蔽各列繼承之存取器(帳本R32), 一律回傳陣列
//自訂標籤之列(cloneRows不複製者)改以只含其自有欄位之一般物件複製後換回其原型
//不是一列之元素為原物件, 不複製亦不讀取其成員, 供其後之拒絕與error事件之data交回; 惟位元組值仍複製, 不能讀取者整批拒絕
//讀取成員而拋錯者不攔截, 由呼叫端轉為其既有之錯誤
let copyRows = (data) => {
    let origins = new WeakSet()
    let rows = []
    let rs = map(Array.isArray(data) ? data : [data], (v) => {
        if (!isRow(v)) {
            return copyBytes(v) ?? v
        }
        let r = isobj(v) ? cloneRows(v, origins) : Object.setPrototypeOf(cloneRows({ ...v }, origins), Object.getPrototypeOf(v))
        rows.push(r)
        return r
    })
    hideAccessors(rows, { keys, origins, isForeign: isForeignNative })
    return rs
}


//copyForEvent, 逐筆事件之data(帳本R28): 已複製並遮蔽之一列再複製一份並同樣遮蔽, 回傳只含該列之陣列; 監聽函數改動收到之列, 不得改到尚未寫入之列與其後之整批事件; 不是一列者原樣
//各欄以定義而不以賦值設置: 原型上有同名setter者(補入之主鍵即可能為此), 賦值會呼叫該setter而少了該欄
export let copyForEvent = (v) => {
    if (!isRow(v)) {
        return [v]
    }
    let origins = new WeakSet()
    let ks = Reflect.ownKeys(v).filter((k) => Object.prototype.propertyIsEnumerable.call(v, k))
    let vs = cloneRows([ks.map((k) => v[k])], origins)[0]
    let r = Object.create(Object.getPrototypeOf(v))
    ks.forEach((k, i) => Object.defineProperty(r, k, { __proto__: null, value: vs[i], writable: true, enumerable: true, configurable: true }))
    return hideAccessors([r], { keys, origins, isForeign: isForeignNative })
}


//chkRows, 檢核整批之各元素皆為一列(帳本R31), 回傳null或錯誤訊息
export let chkRows = (rows) => {
    let k = rows.findIndex((v) => !isRow(v))
    return k < 0 ? null : `invalid data[${k}]: must be an object`
}


export default copyRows
