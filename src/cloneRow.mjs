import cloneDeepWith from 'lodash-es/cloneDeepWith.js'
import isObject from 'lodash-es/isObject.js'


let isBuf = (v) => v instanceof ArrayBuffer || v instanceof SharedArrayBuffer


//copyBuf, 複製ArrayBuffer或SharedArrayBuffer之一段為同種類者; 不用slice: 長度0之SharedArrayBuffer會拋錯(V8)
let copyBuf = (ab, offset = 0, len = ab.byteLength) => {
    let r = ab instanceof SharedArrayBuffer ? new SharedArrayBuffer(len) : new ArrayBuffer(len)
    new Uint8Array(r).set(new Uint8Array(ab, offset, len))
    return r
}


//copyBytes, 位元組值者回傳其所指範圍之複本, 其餘回傳undefined
let copyBytes = (v) => {
    if (Buffer.isBuffer(v)) {
        return Buffer.from(v)
    }
    if (ArrayBuffer.isView(v)) {
        return new v.constructor(copyBuf(v.buffer, v.byteOffset, v.byteLength))
    }
    return isBuf(v) ? copyBuf(v) : undefined
}


/**
 * 深層複製數據，位元組值(Buffer、型別陣列、DataView、ArrayBuffer、SharedArrayBuffer)之內容亦為獨立之複本(R28 S79、S80)
 *
 * 註: lodash之cloneDeep對位元組值不足以脫勾：BigInt64Array、BigUint64Array、Float16Array、SharedArrayBuffer原樣交回；
 * Buffer於打包後之dist以buffer.slice()複製，與原值共用記憶體(直接使用src時則不共用，故只測src看不出)
 * 註: 其餘同cloneDeep：Blob、函數、帶自訂標籤之物件等不複製者原樣交回，讀取成員拋錯者照樣拋出
 *
 * @ignore
 * @param {*} data 輸入數據
 * @returns {*} 回傳複本
 */
let cloneData = (data) => cloneDeepWith(data, copyBytes)


/**
 * 深層複製一列數據，供寫入途中發出之事件使用(R28)：監聽函數改動收到之列，不得改到尚未寫入之列與呼叫端之值
 *
 * 註: 一般物件以其自有可列舉欄位另建一列再換回原型，不直接複製：lodash以賦值設各欄，原型上有同名setter者會呼叫該setter而複本少了該欄(補入之主鍵即為此)；
 * lodash不複製而原樣交回者(帶自訂標籤，即類別以原型之Symbol.toStringTag所定)同此處置
 *
 * @ignore
 * @param {*} v 輸入一列數據
 * @returns {*} 回傳複本，非物件者原樣回傳
 */
function cloneRow(v) {
    if (!isObject(v)) {
        return v
    }

    //c, 內建種類(Date、Map、陣列等)之複本
    let c = Object.prototype.toString.call(v) === '[object Object]' ? v : cloneData([v])[0]

    return c === v ? Object.setPrototypeOf(cloneData({ ...v }), Object.getPrototypeOf(v)) : c
}


export default cloneRow
export { cloneData }
