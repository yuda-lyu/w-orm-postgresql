import isObject from 'lodash-es/isObject.js'
import cloneData from 'wsemi/src/cloneData.mjs'


/**
 * 深層複製一列數據(含位元組值之內容)，供寫入途中發出之事件使用(R28)：監聽函數改動收到之列，不得改到尚未寫入之列與呼叫端之值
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
    let c = Object.prototype.toString.call(v) === '[object Object]' ? v : cloneData(v)

    return c === v ? Object.setPrototypeOf(cloneData({ ...v }), Object.getPrototypeOf(v)) : c
}


export default cloneRow
