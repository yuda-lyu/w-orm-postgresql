# 規則帳本:主鍵

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R5 主鍵值

- 規則(主鍵值之**讀取**只讀自有可列舉屬性,見 R10;本條管**值之有效性**):`checkPk` 只接受原始值(字串〔不得含 NUL 或孤立代理字元,判定由 wsemi `chkOrmStr` 單一擁有,見 R17:孤立代理經 UTF-8 送出變 U+FFFD,`del({id:'\ud800'})` 會誤刪主鍵為 U+FFFD 之列;**首尾皆 `$` 之字串為一般字面值**〕、數值〔`isnum`:除 NaN 外皆可,**±Infinity 為有效主鍵值**(FLOAT8 主鍵可存,HEAD 行為,`api-matrix` 守住);find 內之數值則只接受有限者〕、布林)與真 Date(內部槽、有效時間值);包裝物件(`Object(5)`)與其他物件一律無效;條件以 `lowerFindEq(pkName, cleanPk(pkv))` 構成(Date 以內部槽重建,不帶呼叫端附加之屬性),值恆為綁定參數;selectByPk、insert、insertBulk、save、del 共用同一 `checkPk`.
- 盤點:`rg -n "checkPk\(" src/WOrmPostgresql.mjs` → 4(定義 + `checkData`〔insert、insertBulk、save 共用,檢核資料內之主鍵值〕、selectByPk、del);判準:每一個把主鍵值構成條件之站點皆先經 `checkPk`,且條件以 `lowerFindEq(pkName, cleanPk(pkv))` 構成(`rg -n "cleanPk\(" src/WOrmPostgresql.mjs`).Date 主鍵須為真 Date:原型為 `Date.prototype`,或為他領域(`vm`、jest)之 `Date.prototype`(`localOf`,只看描述子),且無自有屬性;子類別與裝飾過之 Date 於各站點被不同函數以不同方式解讀,一律視為無效.他領域者經 `cleanPk` 以其時刻重建為本領域之 Date 後使用(2026-12-29).
- 測試:`api-write-safety` W3 與〈a Date made in another context as the primary key〉、`unit-copyrows`(他領域之 Date 主鍵,五函數)、`api-find` S6.

## R10 主鍵只讀自有可列舉屬性(run03;W8)

- 規則:資料物件(insert、insertBulk、save、del 之 `data` 元素)之主鍵一律經 `ownPk(v)`(`propertyIsEnumerable.call(v, pk) ? v[pk] : undefined`,`v` 為 `null`/`undefined`/非物件者回 `undefined`)讀取,不經 lodash `get`:`get` 會讀**繼承**值,資料型原型汙染(JSON 造得出,如不安全 merge 了 `{"__proto__":{"time":"k7"}}`)下缺主鍵之資料(`del([{}])`)會作用於汙染值所指之列(HEAD 實測 `del` 刪掉 `k7` 列);主鍵定義於類別原型 getter 之用法同時失效(破壞性變更,使用者/主控裁示:庫內資料皆為 JSON/一般物件,與 w-serv-orm 第 60 項 D1「只迭代自有可列舉鍵」一致).
- 站點全集(`rg -n "ownPk\(|get\(v, pkName\)|get\(v, pk" src/WOrmPostgresql.mjs`):`ownPk(` 定義 1 + 呼叫 3 處——`rowErrOf`(`insert`、`insertBulk` 經 `checkData`、`save` 經逐筆檢核共用,檢核主鍵有效性;`del` 之 `reasons` 另以 `isRow(v)` 先判,不是一列之元素視為缺主鍵)、`pkSnapshot`(`save`、`del` 於檢核當下取得主鍵快照,`del` 只對 `isRow(v)` 為真者取,故不執行其餘元素之主鍵存取器;`save`、`del` 之 `pkv` 取自該快照)、`del` 之 `reasons`(逐筆主鍵檢核);`get(…, pkName)` 讀輸入主鍵者 0 處(`save` 之待寫入欄由 `ownData` 去除主鍵,非讀取輸入之主鍵);pg1205b 起 `insert(returnList)` 不再讀輸入之主鍵:逐筆結果取自 `rowCount`,原 `listOfInserted` 已移除.
- 缺自有主鍵者之處置不新增語意,沿用各函數既有「缺主鍵」:`checkData` 拋 `invalid id: primary key is missing at [data[i].<pk>]`(整批 reject,發 1 次 `error`,無寫入;第 66 項起不回顯值);`save` 同為整批 reject(T6);`del` 該筆 `ok:0`、`err` 同詞彙(取批次索引)、每筆發 1 次 `error`,其餘筆照常.`selectByPk(pk)` 之主鍵值由呼叫端直接給,不受影響.
- **入口守衛**:「沒有資料」之判定見 R27(`hasRows`).不在陣列內之單一物件而**沒有任何可列舉鍵**者(例如主鍵只在類別原型 getter、或為自有不可列舉屬性,且無其他可列舉鍵)為沒有資料——`del`/`save` 回 `[]`、`insert`/`insertBulk` 回 `{n:0,nInserted:0,ok:1}`,不發 `error`、不送任何語句;陣列內之同一物件不論陣列長度皆走上述缺主鍵處置(`del` 逐筆 `ok:0`、其餘整批 reject),繼承值不作用於任何列.測試:`api-write-safety`〈own non-enumerable pk and prototype-only pk〉.
- 測試:`api-write-safety`〈own pk only〉(`Object.prototype.time` 汙染下 `del([{}])`/`save`/`insert` 不作用於汙染值所指之列;原型/類別 getter 主鍵視為缺主鍵).
