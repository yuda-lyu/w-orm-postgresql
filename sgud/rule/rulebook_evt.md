# 規則帳本:事件、列之形狀與快照

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R25 失敗與事件之回報形狀(op1534,2026-12-24;S61–S63)

- S61 `error` 事件之訊息與 `save`、`del` 逐筆之 `err` 恆為**非空字串**,一律經 `getErrMsg`(wsemi `getErrorMessage(err)`,取不到者為固定詞彙 `unknown error`);`AggregateError` 自身有訊息者只取之,不附加各項(與 w-orm 同族一致);自身無訊息者為其 `errors` 各項之訊息(wsemi 1.9.127 起);reject 之值仍為原錯誤物件(`code` 可讀),不以字串 reject.盤點:`rg -n "err: err\.message|res = err\.message|String\(err" src/WOrmPostgresql.mjs`(須為空)、`rg -n "err: getErrMsg\(err\)" src/WOrmPostgresql.mjs`(4 處:save 建句、UPSERT、UPDATE 與 del).測試:`unit-diagerr` F7(訊息表)、F3;`unit-clienterr` C2;`unit-end-after-write` E2.
- S62 `change` 事件之 `res` 為複本(`emitChange` 內 `cloneDeep(res)`,有訂閱者時才複製);`error` 事件之逐筆 `data` 亦為複本.訂閱函數改寫收到之物件或拋錯,不得改變回傳值與其後之事件.盤點:`rg -n "ee\.emit\(" src/WOrmPostgresql.mjs`(恰 2,於 `emitChange`、`emitError`).整批事件之 `data`:寫入類為該次之輸入(`createTable` 為樣本),`select`、`selectByPk`、`delAll` 為 `null`;整批失敗者只發 `error` 而不發 `change`.測試:`unit-end-after-write` E6(6 種寫入形態 × 改寫／拋錯)、E7(整批成功與失敗之事件全序列與 `data`);`unit-wellformed`〈should return per-record failures of save and del …〉(逐筆 `error` 事件之 `data` 為該筆,以一元素之陣列給出).
- S63 `save` 之 `option.autoInsert` 只有 `false` 關閉,其餘值(`null`、`0`、`''`、`NaN` 等)皆為預設 `true`(`getOpt(option, 'autoInsert', true) !== false`).理由:原以真假值判定,誤給 `0` 或 `null` 者該筆不新增而結果為 `ok: 1`,呼叫端看不出未寫入.測試:`unit-readable-probe`(13 種值 × 主鍵不存在／已存在).

## R30 `change`、`error` 經 wsemi `evEmit` 派發(2026-12-29;w-orm 系列一致)

- 兩事件一律以 `evEmit(ee, <事件>, <引數陣列>, { funError })` 派發,不得直接呼叫 `ee.emit`.每個訂閱函數皆被呼叫;同步拋錯者與回傳之原生 Promise 被拒絕者,各經 `funError` 輸出一次診斷,不影響操作之結果,不成為未處理之拒絕;操作不等待 `async` 之訂閱函數.
- 診斷之標籤(`change handler threw`、`error handler threw`)、摘要(`mode`、`errType`、`errCode`)與去向見 R18.
- `change` 於操作整批成功後發出,含 0 筆異動者,實際筆數看 `res`;`save` 另於每筆新增後發 `mode` 為 `insert` 者.`res` 為複本,沒有訂閱函數者不複製.
- 盤點:`rg -n "evEmit\(" src/WOrmPostgresql.mjs`(2,於 `emitChange`、`emitError`);`rg -n "ee\.emit\(" src`(空).
- 測試:`unit-eventsend`,於子行程執行 `test/tools/eventSendScenario.mjs` 並計數 `unhandledRejection` 為 0.

## R31 一列之形狀(2026-12-29;w-orm 系列一致)

- 判準為統一規格 T15.2,單一擁有者為共用之 `src/hasRows.mjs`(`isRow`、`isBuiltin`、`hasRows`):內建型別之物件(含 `Blob`、`File`、`URL` 與以內建類別之原型為原型者)不論有無自有欄位皆不是一列.
- `insert`、`insertBulk`、`save` 之陣列內有元素不是一列者,先於主鍵與資料之檢核、先於連線整批拒絕:`invalid data[<k>]: must be an object`,`k` 為索引最小者,`error` 事件恰一次.
- 沒有資料之形態不變(R27):`[]`、`[null]`、`[undefined]`、`['']`、`[NaN]`、`[[]]`、不在陣列內之 `{}` 與非物件.
- `del` 不整批拒絕:不是一列之元素為該筆 `ok:0`、`invalid id: primary key is missing at [data[<k>].<pk>]`,不讀取其主鍵.
- 不是一列之元素不複製、不讀取其成員,`error` 事件之 `data` 內為原物件;位元組值除外,照常複製而不能讀取者整批拒絕(R32).
- 盤點:`rg -n "assertRows\(" src/WOrmPostgresql.mjs`(定義 1、`checkData` 1、`save` 1,皆為該處檢核之首);`rg -n "isRow\(" src/WOrmPostgresql.mjs`(3:可讀性探針 1、`del` 取主鍵與判定缺主鍵 2).判斷使用端所給之列者一律用 `isRow`,不用 wsemi 之 `isobj`、`iseobj`.
- 測試:`unit-hasrows`(判準)、`unit-rowshape`(接線).

## R32 檢核通過之值即寫入之值:複本之上不執行呼叫端之程式(2026-12-29;w-orm 系列一致)

- 寫入入口之資料只於複製時讀取一次(`copyRows`);其後之檢核、主鍵判定、比對、序列化與事件皆只讀該複本,不另複製第二份供檢核.
- 作法為統一規格 T15.4,由共用之 `src/hideAccessors.mjs` 為之.本套件所給之 `keys`(`src/copyRows.mjs`)為 `constructor`、`toPostgres`、`toJSON`、`toISOString`、`valueOf`、`toString`、`Symbol.toPrimitive`、`Symbol.toStringTag`;`isForeign` 為 `isForeignNative`:只有恰為他領域內建類別之實例才換原型,子類別保留,故 `Date` 之子類別仍不得為主鍵(R5).
- **由列另建之物件交給事件者,遮蔽不得失去**.站點全集二處:`copyForEvent`(逐筆事件,R28 S79)與 `cvFields`(換算欄位值,R28 S72).新增由列另建物件而交給使用端者須同樣處置.
- 不複製而仍為原物件者(`Error`、以存取器或唯讀屬性自訂標籤之巢狀物件)不得改動;以物件身分判定(`cloneRows` 之 `origins`).
- 他領域(`vm`、jest)之 `Date`、`Map`、`Set`、`ArrayBuffer`、`SharedArrayBuffer`、型別陣列、`DataView`,複本之原型改為本領域之同類,其結果與本領域者相同;位元組值之內容由共用之 `src/copyBytes.mjs` 複製(統一規格 T15.3),不能讀取者(內容已轉移,或緩衝區縮小至容不下)整批拒絕(`invalid data: must be a readable value`).
- 自有之存取器於複製時讀取一次,轉為資料屬性;原型上之方法 `toJSON`、`toPostgres` 照用;原型上之可列舉資料屬性不存入,其字串仍受良構檢核(R17).
- 盤點:`rg -n "copyRows\(" src/WOrmPostgresql.mjs`(1,於 `cloneInput`);`rg -n "chkOrmData\(" src/WOrmPostgresql.mjs`(1,其引數為待寫入之複本);`rg -n "Object.create\(Object.getPrototypeOf|\{ \.\.\.v \}" src`(3:上述二站點,與 `copyRows` 內自訂標籤之列,其後即遮蔽).
- 測試:`unit-hideaccessors`、`unit-copybytes`(共用檔之行為)、`unit-copyrows`(接線)、`unit-readable-align`(複製次數)、`api-write-safety`〈the input changed right after the call…〉與〈the rows of the events hide the accessors…〉(真 PostgreSQL:六種寫入 × 成功、檢核拒絕、資料庫拒絕 × 四種欄位,監聽函數讀取後存取器執行 0 次;工具 `test/tools/accRows.mjs`).
- 已知限制:①不複製者與 `Map` 之鍵仍為呼叫端之物件;②複製時以賦值建立欄位,原型上有同名 setter 者由其處理;③型別陣列子類別之原型上之存取器不遮蔽.

## R35 呼叫當下之快照(2026-12-29;w-orm 系列一致)

- 八個函數之資料、條件、`order`、主鍵與選項,皆於第一個 `await` 之前取成複本或取值完畢;呼叫返回後改動原物件(改值、加鍵、刪鍵)不影響該次操作.
- 測試:`unit-copyrows`(各函數逐一改動)、`api-write-safety`〈the input changed right after the call…〉(隨機操作 3 個種子,與未受干擾者逐操作比對回傳值與資料表內容).
