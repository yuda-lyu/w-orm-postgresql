import { types } from 'util'
import map from 'lodash-es/map.js'
import cloneDeepWith from 'lodash-es/cloneDeepWith.js'
import cloneData from 'wsemi/src/cloneData.mjs'


//copyBytes, 位元組值(以內部槽判定, 他領域者亦同)以wsemi之cloneData複製, 其餘回傳undefined, 由cloneDeepWith處理
//緩衝區已分離(內容已轉移至他處)者拋錯而整批拒絕: cloneData將其複製為長度0, 會存成空值而沒有提示
let copyBytes = (v) => {
    let isView = ArrayBuffer.isView(v)
    if (!isView && !types.isAnyArrayBuffer(v)) {
        return undefined
    }
    new Uint8Array(isView ? v.buffer : v) // eslint-disable-line no-new
    return cloneData(v)
}


//cloneRows, 複製寫入入口之資料(陣列), 逐元素各自複製(帳本R27、R28)
//以[v]複製後取[0]: 函數、Error等無法複製者, cloneDeepWith於頂層回傳空物件而於陣列內保留原值, 須保留原值才能由其後之檢核認出其不是列
//origins, 記入所走訪之各個原物件, 供呼叫端辨認結果內何者未複製而仍為原物件(Error、Blob、自訂標籤者等)
//讀取成員而拋錯者不攔截, 由呼叫端轉為其既有之錯誤
let cloneRows = (data, origins = new WeakSet()) => {
    return map(data, (v) => cloneDeepWith([v], (e) => {
        if (e !== null && typeof e === 'object') {
            origins.add(e)
        }
        return copyBytes(e)
    })[0])
}


export default cloneRows
